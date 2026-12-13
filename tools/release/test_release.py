"""Local tool checks. The real npm build here uses v0.1.0 plus the new packer only."""
import io
from contextlib import redirect_stdout
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import candidate
from common import ROOT, WEB, HTML, clean_env, digest, git, now, run
from review_v010 import REV
from verify import SUMS, ZIP, archive_bytes, manifest, verify


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.dist = self.root / 'dist'
        self.files = candidate.snapshot()
        self.pages = {name: name.encode() for name in HTML}
        self.assets = candidate.package(self.files, self.pages)

    def test_source(self):
        tests = sorted(str(path.relative_to(ROOT)) for path in (ROOT / WEB).glob('*.test.mjs'))
        print(now(), 'web tests', tests)
        self.assertIn(str(WEB / 'policy.test.mjs'), tests)
        self.assertIn(str(WEB / 'v2-baseline.json'), self.files)
        for name in tests:
            self.assertEqual(self.files[name], (ROOT / name).read_bytes())
        self.assertEqual({n for n in self.files if n.startswith('evidence/')}, set(candidate.FIXTURES))
        self.assertFalse(any('node_modules/' in n or n.startswith('vm/') or
                             n.endswith(('.zip', '.wallet.json', SUMS)) for n in self.files))

    def test_project_license(self):
        docs = {n: data for n, data in self.files.items() if candidate.document(n)}
        with ZipFile(io.BytesIO(self.assets[ZIP])) as archive:
            self.assertEqual(archive.read('LICENSE'), (ROOT / 'LICENSE').read_bytes())
            self.assertIn(b'MIT License', archive.read('LICENSE'))
        docs.pop('LICENSE')
        with self.assertRaisesRegex(ValueError, 'missing or unexpected'):
            archive_bytes(self.pages, docs)

    def test_unsigned(self):
        candidate.materialize(self.assets, self.dist)
        verify(self.dist, checksums_only=True)
        with self.assertRaises(ValueError):
            verify(self.dist)
        with self.assertRaises(ValueError):
            verify(self.dist, public_key=self.root / 'missing', fingerprint='1' * 40)
        run(['sha256sum', '--strict', '--check', SUMS], self.dist, clean_env(self.root / 'home'),
            self.root / 'sha256.log')
        with ZipFile(self.dist / ZIP) as archive:
            for name, data in self.files.items():
                if candidate.document(name):
                    self.assertEqual(archive.read(name), data)
        for name, data in self.assets.items():
            with self.subTest(name=name):
                (self.dist / name).write_bytes(bytes([data[0] ^ 1]) + data[1:])
                with self.assertRaisesRegex(ValueError, 'outer checksum'):
                    verify(self.dist, checksums_only=True)
                (self.dist / name).write_bytes(data)
                print('PASS rejected altered', name)
        (self.dist / 'unexpected').write_bytes(b'x')
        with self.assertRaises(ValueError):
            verify(self.dist, checksums_only=True)

    def test_offline_template_with_gpg_stub(self):
        script = ROOT / 'tools/release/sign-offline.sh'
        subprocess.run(['sh', '-n', script], check=True)
        env = clean_env(self.root / 'home')
        # Record only arguments. No invocation of a signing executable or keyring.
        stub = self.root / 'gpg'
        stub.write_text('#!/bin/sh\nprintf "%s\\n" "$@" >> "$HOME/arguments"\n')
        stub.chmod(0o700)
        env['PATH'] = str(self.root) + ':' + env['PATH']
        args = Path(env['HOME']) / 'arguments'
        cmd = ['sh', str(script), '--sign-offline', str(self.dist)]
        fingerprint = '1' * 40
        log = self.root / 'template.log'
        candidate.materialize(self.assets, self.dist)
        self.assertNotEqual(run(cmd + ['SHORT'], self.root, env, log, check=False), 0)
        (self.dist / SUMS).write_bytes(b'invalid')
        self.assertNotEqual(run(cmd + [fingerprint], self.root, env, log, check=False), 0)
        self.assertFalse(args.exists())
        (self.dist / SUMS).write_bytes(self.assets[SUMS])
        run(cmd + [fingerprint], self.root, env, log)
        self.assertEqual(args.read_text().splitlines(), ['--version', '--local-user', fingerprint,
                         '--armor', '--detach-sign', '--digest-algo', 'SHA256', '--output',
                         str(self.dist / (SUMS + '.asc')), str(self.dist / SUMS)])
        print('PASS stub only, no real signing. Refused bad fingerprint and bad manifest before invocation')

    def test_rehashed_zip(self):
        docs = {n: data for n, data in self.files.items() if candidate.document(n)}
        changed = archive_bytes({**self.pages, HTML[0]: b'changed'}, docs)
        for label, data in [('ZIP HTML', changed), ('ZIP structure', self.assets[ZIP] + b'junk')]:
            with self.subTest(label=label):
                payload = {**self.pages, ZIP: data}
                candidate.materialize({**payload, SUMS: manifest(payload)}, self.dist)
                with self.assertRaises(ValueError):
                    verify(self.dist, checksums_only=True)
                print('PASS rejected rehashed', label)
        for name in ('README.md', '../unexpected.txt', SUMS):
            buf = io.BytesIO()
            with ZipFile(io.BytesIO(self.assets[ZIP])) as src, ZipFile(buf, 'w') as dst:
                for n in src.namelist():
                    dst.writestr(n, src.read(n) + (b'x' if n == name else b''))
                if name.startswith('..'):
                    dst.writestr(name, b'x')
            payload = {**self.pages, ZIP: buf.getvalue()}
            candidate.materialize({**payload, SUMS: manifest(payload)}, self.dist)
            with self.assertRaisesRegex(ValueError, 'unexpected ZIP path|inner checksum'):
                verify(self.dist, checksums_only=True)
            print('PASS rejected rehashed ZIP with altered', name)

    def test_pipeline_with_synthetic_pages(self):
        for diverge in (True, False):
            seen = set()

            def fake_build(src, env, log):
                self.assertNotIn(env['HOME'], seen)
                seen.add(env['HOME'])
                self.assertTrue((src / WEB / 'policy.test.mjs').exists())
                self.assertFalse((src / WEB / 'node_modules').exists())
                output = src / 'slh-wallet'
                for name, data in self.pages.items():
                    (output / name).write_bytes(data + (b'x' if diverge and len(seen) == 2 else b''))
                return output

            out = self.root / str(diverge)
            with patch.object(candidate, 'build', fake_build), redirect_stdout(io.StringIO()):
                if diverge:
                    with self.assertRaisesRegex(ValueError, 'builds differ'):
                        candidate.candidate(out)
                    self.assertFalse((out / 'dist').exists())
                else:
                    candidate.candidate(out)
                    verify(out / 'dist', checksums_only=True)
                self.assertEqual(len(seen), 2)
            print('PASS synthetic pages, divergence blocked' if diverge else 'PASS synthetic pages, identical pair accepted')

    def test_packer(self):
        # Supply the new worker's build inputs to the historical packer test.
        # The archived online entry has no reference to the Worker constant.
        src = self.root / 'source'
        src.mkdir()
        subprocess.run(['tar', '-x', '-C', src], input=git('archive', '--format=tar', REV), check=True)
        for name in ('pack.mjs', 'template-slots.mjs', 'coins-worker.js', 'coins.js', 'policy.js'):
            data = self.files[str(WEB / name)]
            (src / WEB / name).write_bytes(data)
            print(name, digest(data))
        env = clean_env(self.root / 'home')
        log = self.root / 'packer.log'
        command = ['npm', 'run', '--prefix', str(WEB), 'build']

        def reject(label, message='Run npm ci'):
            before = log.stat().st_size if log.exists() else 0
            self.assertNotEqual(run(command, src, env, log, check=False), 0)
            self.assertIn(message, log.read_bytes()[before:].decode())
            self.assertFalse(any((src / 'slh-wallet' / n).exists() for n in HTML))
            print('PASS rejected', label)

        try:
            reject('absent node_modules')
            run(['npm', 'ci', '--prefix', str(WEB), '--ignore-scripts', '--no-audit', '--no-fund'], src, env, log)
            modules = src / WEB / 'node_modules'
            legacy = src / 'references/slh-web/node_modules'
            legacy.parent.mkdir(parents=True)
            modules.rename(legacy)
            reject('legacy fallback with a complete install')
            legacy.rename(modules)
            ancestor = src / 'node_modules/@noble/hashes'
            ancestor.parent.mkdir(parents=True)
            hashes = modules / '@noble/hashes'
            hashes.rename(ancestor)
            reject('missing local hashes with ancestor installed')
            hashes.symlink_to(ancestor, target_is_directory=True)
            reject('linked dependency')
            hashes.unlink()
            ancestor.rename(hashes)
            fixture = src / 'slh-wallet/wallet/fixtures/testnet-10-under1/digest.bin'
            backup = fixture.read_bytes()
            fixture.write_bytes(bytes(32))
            reject('altered binary fixture', 'V2 public template or fixture changed')
            fixture.write_bytes(backup)
            expected = git('show', f'{REV}:slh-wallet/{SUMS}')
            run(command, src, env, log)
            self.assertEqual(expected, manifest({n: (src / 'slh-wallet' / n).read_bytes() for n in HTML}))
            print('PASS patched packer reproduces all v0.1.0 HTML')
        finally:
            print(log.read_text())


if __name__ == '__main__':
    unittest.main(verbosity=2)
