"""Build the reviewed worktree twice, then stage a verified unsigned candidate."""
import argparse
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

from common import ROOT, WEB, HTML, build, clean_env, dependencies, digest, git, now, require, save
from verify import DOCS, ZIP, SUMS, archive_bytes, document, manifest, verify

# Only the web project, its helpers, public fixtures, documentation and the
# release tools participate. Exclude previous outputs, VM work and evidence.
# Immutable public Full records used by the offline prevout tests. Never copy
# the evidence directory wholesale into an isolated build or the ZIP.
FIXTURES = {
    'evidence/followup/repeat-vector-10.kaspa.green-0.json': '0c77917c8d104c990c04b3e83e11374fd7df4b32fd4cc09e84a63fc1899e3fde',
    'evidence/followup/repeat-vector-10.kaspa.green-1.json': '6e15e79f6d7be0c5578536eb11978fadf06b5ef6da5eb13e5201bb3766b0f7d9',
    'evidence/followup/repeat-vector-10.kaspa.green-2.json': '64a61ae5941b19d1e91cb8927dca9d03ff73e8230b517cb4bc0ec2137110e466',
    'evidence/followup/spend-1-review.json': '25d314ae8cde51e8ec91944e0e303e2331b75050adf646e5a8b5272d15c01224',
}
SOURCE = re.compile(
    r'\.gitattributes|\.gitignore|base/package\.json|base/src/[\w.-]+\.js|'
    r'slh-wallet/(?:binding|scriptgen)\.py|slh-wallet/wallet/(?:[\w.-]+\.py|english\.txt)|'
    r'slh-wallet/wallet/fixtures/testnet-10-under1/(?:pk|digest|signature)\.bin|'
    r'slh-wallet/web/(?:package(?:-lock)?\.json|v2-baseline\.json|[\w.-]+\.(?:m?js|css|html|py))|'
    r'tools/release/(?:[\w.-]+\.py|sign-offline\.sh)', re.ASCII)


def snapshot():
    files = {}
    paths = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
                '.gitattributes', '.gitignore', 'base', 'slh-wallet', 'docs', 'tools/release',
                'README.md', 'SECURITY.md', 'CHANGELOG.md', 'LICENSE', 'LICENSE.md', 'LICENSE.txt')
    for raw in paths.split(b'\0'):
        name = raw.decode()
        if not (document(name) or SOURCE.fullmatch(name)):
            continue
        path = ROOT / name
        require(path.resolve() == path and not path.is_symlink(), 'linked source ' + name)
        if not path.exists():  # unstaged deletion
            continue
        require(path.is_file(), 'expected file ' + name)
        files[name] = path.read_bytes()
    for name, pin in FIXTURES.items():
        path = ROOT / name
        require(path.resolve() == path and path.is_file(), 'missing or linked fixture ' + name)
        files[name] = path.read_bytes()
        require(digest(files[name]) == pin, 'unexpected public fixture ' + name)
    tests = {str(p.relative_to(ROOT)) for p in (ROOT / WEB).glob('*.test.mjs')}
    require(tests and tests <= files.keys(), f'missing web tests {sorted(tests - files.keys())}')
    require(str(WEB / 'v2-baseline.json') in files, 'missing V2 test baseline')
    require(DOCS <= files.keys(), f'missing documents {sorted(DOCS - files.keys())}')
    require(digest(files['.gitattributes']) == 'e80394fcd8cc3f0407a92378816fa5c9a4e67d4ca31310dc94058d50f1693757',
            'review changed .gitattributes before packaging')
    return files


def materialize(files, src):
    for name, data in files.items():
        path = src / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


def package(files, pages):
    docs = {name: data for name, data in files.items() if document(name)}
    assets = {**pages, ZIP: archive_bytes(pages, docs)}
    assets[SUMS] = manifest(assets)
    return assets


def candidate(out):
    out.mkdir(parents=True)
    revision = git('rev-parse', 'HEAD').decode().strip()
    files = snapshot()
    inputs = manifest(files)
    (out / 'inputs.sha256').write_bytes(inputs)
    previous = ROOT / 'slh-wallet' / SUMS
    if previous.exists():
        require(previous.resolve() == previous and previous.is_file(), 'unexpected prior manifest path')
        (out / 'prior-SHA256SUMS.txt').write_bytes(previous.read_bytes())
    version = json.loads(files[str(WEB / 'package.json')])['version']
    lock = json.loads(files[str(WEB / 'package-lock.json')])
    require(version == lock['version'] == lock['packages']['']['version'], 'package versions disagree')
    record = dict(start=now(), version=version, base_revision=revision, source='worktree',
                  inputs_sha256=digest(inputs), lock_sha256=digest(files[str(WEB / 'package-lock.json')]),
                  builds=[], publisher_signature='BLOCKED')
    save(out / 'build-info.json', record)
    print('Worktree SHA-256', digest(inputs), flush=True)
    first = None
    for number in (1, 2):
        log = out / f'build-{number}.log'
        print(now(), 'Building in a fresh directory. Log', log, flush=True)
        with TemporaryDirectory(dir=out) as tmp:
            src = Path(tmp) / 'source'
            materialize(files, src)
            if number == 1:
                save(out / 'packages.json', dependencies(src))
                record['packages_sha256'] = digest((out / 'packages.json').read_bytes())
            built = build(src, clean_env(Path(tmp) / 'home'), log)
            for name, original in files.items():
                require((src / name).read_bytes() == original, f'build changed input {name}')
            pages = {name: (built / name).read_bytes() for name in HTML}
            assets = package(files, pages)
            record['builds'].append({name: digest(data) for name, data in assets.items()})
            save(out / 'build-info.json', record)
            if first is None:
                first = assets
            else:
                require(assets == first, 'builds differ, see build-info.json. Publication blocked')
    require(snapshot() == files and revision == git('rev-parse', 'HEAD').decode().strip(),
            'worktree inputs or HEAD changed while building. Rebuild from a stable tree')
    with TemporaryDirectory(dir=out) as tmp:
        staging = Path(tmp) / 'dist'
        materialize(first, staging)
        verify(staging, checksums_only=True)
        staging.rename(out / 'dist')
    record.update(end=now(), reproducibility='PASS')
    save(out / 'build-info.json', record)
    print(first[SUMS].decode(), end='')
    print('PASS two identical builds. Unsigned candidate', out / 'dist')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='new directory for evidence and dist/')
    candidate(parser.parse_args().output.resolve())
