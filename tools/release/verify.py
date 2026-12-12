"""Verify a complete, flat SLH Wallet candidate directory from trusted source code."""
import argparse
import io
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_STORED

from common import HTML, clean_env, digest, require

ZIP = 'slh-wallet-tn10.zip'
SUMS = 'SHA256SUMS.txt'
SIG = SUMS + '.asc'
DOCS = {'LICENSE', 'README.md', 'CHANGELOG.md', 'SECURITY.md', 'slh-wallet/web/README.md',
        'base/licenses/rusty-kaspa-ISC.txt', 'docs/BUILD.md', 'docs/SIGNING.md',
        'docs/PROTOCOL.md', 'docs/TN10.md', 'docs/VAULT.md'}


def document(name):
    return name in DOCS or bool(
        re.fullmatch(r'(?:slh-wallet/web/)?docs/[A-Za-z0-9][A-Za-z0-9_.-]*\.md', name))


def manifest(files):
    return ''.join(f'{digest(files[name])}  {name}\n' for name in sorted(files)).encode('ascii')


def archive_bytes(pages, docs):
    require(set(pages) == set(HTML) and DOCS <= docs.keys() and all(map(document, docs)),
            'missing or unexpected document or page')
    files = {**pages, **docs}
    require(len({k.lower() for k in files}) == len(files), 'case collision')
    files[SUMS] = manifest(files)
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as archive:
        for name, data in sorted(files.items()):
            info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    return buf.getvalue()


def verify_signature(public_key, fingerprint, signature, message):
    require(re.fullmatch(r'(?:[0-9A-F]{40}|[0-9A-F]{64})', fingerprint), 'full uppercase fingerprint required')
    require(public_key.startswith(b'-----BEGIN PGP PUBLIC KEY BLOCK-----'), 'expected armored public key')
    require(signature.startswith(b'-----BEGIN PGP SIGNATURE-----'), 'expected armored detached signature')
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        env = clean_env(root / 'home')
        cmd = ['gpg', '--no-options', '--homedir', env['HOME'], '--batch', '--no-autostart',
               '--no-auto-key-retrieve', '--no-auto-key-import']
        subprocess.run(cmd + ['--import'], input=public_key, env=env, check=True)
        (root / SIG).write_bytes(signature)
        result = subprocess.run(cmd + ['--status-fd=1', '--assert-signer', fingerprint,
                                '--verify', str(root / SIG), '-'], env=env, input=message,
                                stdout=subprocess.PIPE, check=True)
        statuses = [line.split() for line in result.stdout.decode().splitlines() if line.startswith('[GNUPG:] ')]
        invalid = {'EXPSIG', 'EXPKEYSIG', 'REVKEYSIG', 'BADSIG', 'ERRSIG', 'NO_PUBKEY'}
        require(not any(s[1] in invalid for s in statuses), 'invalid, expired or revoked signature')
        valid = [s for s in statuses if s[1] == 'VALIDSIG']
        # Accept OpenPGP binary and text document signatures. The caller enforces
        # canonical LF bytes independently, even if GPG normalizes text endings.
        require(len(valid) == 1 and valid[0][-2] in ('00', '01') and valid[0][-1] == fingerprint,
                'expected one document signature from the pinned primary key')


def verify(directory, *, checksums_only=False, public_key=None, fingerprint=None):
    expected = {*HTML, ZIP, SUMS}
    if not checksums_only:
        require(public_key and fingerprint, 'supply --public-key and --fingerprint, or explicitly use --checksums-only')
        expected.add(SIG)
    require({p.name for p in directory.iterdir()} == expected, 'unexpected or missing release files')
    files = {}
    for name in expected:
        path = directory / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 64 << 20, name)
        files[name] = path.read_bytes()
    sums = files.pop(SUMS)
    if not checksums_only:
        verify_signature(public_key.read_bytes(), fingerprint, files.pop(SIG), sums)
    # Compare the entire canonical manifest, including names, separators and order.
    require(sums == manifest(files), 'outer checksum manifest mismatch')
    data = files.pop(ZIP)
    with ZipFile(io.BytesIO(data)) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)) and DOCS | {*HTML, SUMS} <= set(names), 'ZIP membership mismatch')
        docs = {}
        for entry in archive.infolist():
            name = entry.filename
            require(entry.compress_type == ZIP_STORED and entry.file_size == entry.compress_size
                    and entry.file_size <= 16 << 20, 'unexpected ZIP size or compression')
            if name in HTML:
                require(archive.read(entry) == files[name], 'ZIP HTML differs from standalone ' + name)
            elif name != SUMS:
                require(document(name), 'unexpected ZIP path ' + name)
                docs[name] = archive.read(entry)
        require(archive.read(SUMS) == manifest({**files, **docs}), 'inner checksum manifest mismatch')
    require(data == archive_bytes(files, docs), 'noncanonical ZIP structure or metadata')
    print('PASS SHA-256, ZIP and', len(docs), 'documents.',
          'Publisher authentication BLOCKED (unsigned).' if checksums_only else 'PASS pinned GPG signature.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--checksums-only', action='store_true', help='unsigned candidate only')
    mode.add_argument('--public-key', type=Path, help='armored publisher public key outside the directory')
    parser.add_argument('--fingerprint', help='independently authenticated primary fingerprint')
    args = parser.parse_args()
    if bool(args.public_key) != bool(args.fingerprint):
        parser.error('use --public-key and --fingerprint together')
    verify(**vars(args))
