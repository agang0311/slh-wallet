"""Compare the unsigned N2/N3 candidate with scoped, public evidence. No network."""
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent / 'release'))
from candidate import snapshot
from common import HTML, ROOT, digest, require
from verify import SUMS, manifest, verify

base = ROOT / 'evidence/n23'
out = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else ROOT / 'evidence/supply/candidate-v012'
dist = out / 'dist'
info = json.loads((out / 'build-info.json').read_bytes())
inputs = manifest(snapshot())
require(inputs == (out / 'inputs.sha256').read_bytes() and digest(inputs) == info['inputs_sha256'], 'input mismatch')
files = {p.name: digest(p.read_bytes()) for p in dist.iterdir()}
require(info['reproducibility'] == 'PASS' and info['builds'] == [files, files], 'build mismatch')
for index in (1, 2):
    log = (out / f'build-{index}.log').read_text().splitlines()
    require(all(line in log for line in ('# tests 75', '# pass 75', '# fail 0', '# skipped 0')), 'test totals')
verify(dist, checksums_only=True)
for name in sorted(files):
    with TemporaryDirectory() as tmp:
        duplicate = Path(tmp) / 'dist'
        shutil.copytree(dist, duplicate)
        path = duplicate / name
        data = bytearray(path.read_bytes())
        data[len(data)//2] ^= 1
        path.write_bytes(data)
        try:
            verify(duplicate, checksums_only=True)
        except ValueError as exc:
            require(str(exc) == 'outer checksum manifest mismatch', 'unexpected rejection')
            print('PASS rejected one-bit change in', name)
        else:
            raise ValueError('tamper accepted')
with ZipFile(dist / 'slh-wallet-tn10.zip') as archive:
    require(archive.read('LICENSE') == (ROOT / 'LICENSE').read_bytes() and archive.read('LICENSE').startswith(b'MIT License\n'), 'license')
for name in HTML:
    page = (dist / name).read_bytes()
    require(all(marker in page for marker in [b'@noble/ciphers/LICENSE', b'@noble/post-quantum/LICENSE', b'@noble/hashes/LICENSE', b'qr/LICENSE-MIT', b'qr/LICENSE\n', b'Copyright (c) 2022-2024 Kaspa developers']), 'third-party notice')
print('PASS MIT archive license and third-party notices')


def report(name, pin=None):
    data = json.loads((base / (name + '.json')).read_bytes())
    require(data['status'] == 'PASS' and (pin is None or data['sha256'] == pin), name)
    return data


cold, hot, combined = (files[name] for name in HTML)
desktop = report('browser/desktop', {name:files[name] for name in HTML})
require(desktop['passed'] == 31 and desktop['mock']['submissions'] == desktop['mock']['denied'] == 0, 'desktop')
ui = report('browser/n23', hot)
require(ui['combinedSha256'] == combined and len(ui['checks']) == 17 and ui['denied'] == 0 and ui['writes'] == 7, 'mock RPC')
require(report('journal/chromium')['externalRequests'] == 0, 'journal')
report('sync/chromium', hot)
for name in ('browser/stress', 'moto/stress'):
    runs = report(name, hot)['runs']
    require([r['count'] for r in runs] == [10000, 10001, 50000, 100000], name)
    require(runs[0]['options'] == 100 and runs[0]['balance'] == '10000', name)
    require(all(r['options'] == 0 and r['balance'] == '—' and 'size limit' in r['notice'] for r in runs[1:]), name)
print('PASS desktop, journal, Combined and address limits on desktop and Moto')
native, signs, modes = report('moto/native'), report('moto/sign', cold), report('moto/modes')
require(native['removedDisposableDownload'] and native['scheme'] == signs['scheme'] == 'content:', 'native file')
for key, name in zip(('cold','hot','combined'), HTML):
    require(native['sha256'][key] == files[name] == (signs['sha256'] if key == 'cold' else modes['sha256'][key]), 'Chrome hash')
for group, count in [(native['checks'], 9), (signs['checks'], 19), (modes['checks']['hot'], 5), (modes['checks']['combined'], 6)]:
    require(len(group) == count and all(value is True for value in group.values()), 'Chrome checks')
require('submitTransaction' not in modes['methods'], 'unexpected mobile submission')
journal = report('moto/journal', hot)
require(journal['reopened'] and journal['paging'] and journal['cleaned'], 'mobile IndexedDB')
print('PASS Moto content URI, synthetic journal, native vault cycle and simulated RPC')
current = base / 'vm/current'
# The probe is a local compilation artifact. Its recorded hash documents the
# execution environment. A source checkout only contains the source inputs.
for line in (current / 'inputs.sha256').read_text().splitlines():
    pin, path = line.split('  ', 1)
    if path == 'vm/.build/target/release/slh-p2sh-probe':
        require(pin == '8efc80106bce8bb4fe9c0652f5bbe6cab6590b7014dca2e060af6526ba594a9a', 'recorded probe')
    else:
        require(digest((ROOT / path).read_bytes()) == pin, 'VM source changed ' + path)
require((current / 'bounds.jsonl').read_bytes() == (base / 'vm/bounds.jsonl').read_bytes(), 'bound changed')
for path, count in [('vm/tests', 144), ('vm/current/tests', 144), ('browser/exports', 6)]:
    *rows, summary = [json.loads(line) for line in (base / (path+'.jsonl')).read_text().splitlines()]
    require(len(rows) == count and all(r['status'] == 'PASS' for r in [*rows, summary]), path)
    if path.startswith('vm/'):
        engine = [r for r in rows if r.get('stage') == 'vm']
        require(len(engine) == 90 and sum(r['kind'] == 'V2' for r in engine) == 66, 'VM cases')
    if path == 'browser/exports':
        require(all(row['vm'] and row['budget'] == 400 and row['units'] <= 2589626 for row in rows[:2]), 'VM budget')
    print('PASS', path, count, 'records')
for name, pin in [('tn10/read', hot), ('tn10/disposable-read', hot), ('sync/tn10-final', None)]:
    nodes = report(name, pin)['nodes']
    require(len(nodes) == (1 if pin is None else 3) and all(n['status'] == 'PASS' and 'submitTransaction' not in n['methods'] for n in nodes), name)
print('PASS TN10 read-only. This check excludes live payments and publisher authentication.')
print('PASS unsigned candidate consistency. Manifest SHA-256', files[SUMS])
