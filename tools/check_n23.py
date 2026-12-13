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
tn10 = base / 'tn10'
wallet = json.loads((tn10 / 'identity.json').read_bytes())
funding = json.loads((tn10 / 'funding.json').read_bytes())
repeat = json.loads((tn10 / 'repeat.json').read_bytes())
require(wallet['html'] == cold and repeat['passed'] == 3 and len({n['node'] for n in repeat['nodes']}) == 3, 'TN10 repeat')
for i in (0, 1, 2):
    if i:
        spend = json.loads((tn10 / f'spend-{i}-accepted.json').read_bytes())
        sub = json.loads((tn10 / f'spend-{i}-submitted.json').read_bytes())
        require(spend['accepted'] and spend['vm']['ok'] and len(spend['nodes']) == 3 and spend['pins']['cold'] == cold, f'spend-{i}')
        if i == 2:
            require(sub['pins']['cold'] == cold and sub['pins']['hot'] == hot and sub['mode'] == 'advanced-simulated-limit', 'spend-2 pin')
        txid, accepting = spend['txid'], spend['accepting']
        coin, outputs, fee = spend['input'], spend['outputs'], int(spend['feeSompi'])
    else:
        txid, accepting = funding['txid'], funding['primaryVerification']['acceptingBlock']
        coin, outputs, fee = funding['input'], funding['outputs'], int(funding['feeSompi'])
    for node in repeat['nodes']:
        host = node['node'].split('/')[2]
        full = json.loads((tn10 / f'repeat-{host}-{i}.json').read_bytes())
        row, header, tx = node['rows'][i], full['chainBlockHeader'], full['acceptedTransaction']
        require(node['status'] == 'PASS' and node['remainingEntries'] == 0 and node['info']['networkId'] == 'testnet-10'
                and full['url'] == node['node'] and full['query']['dataVerbosityLevel'] == 'Full'
                and row['txid'] == txid == tx['verboseData']['transactionId'] and row['accepting'] == accepting == header['hash']
                and row['acceptingDaa'] == header['daaScore'] and row['acceptingBlueScore'] == header['blueScore'], 'TN10 recheck')
        inp, = tx['inputs']
        entry = inp['verboseData']['utxoEntry']
        field = 'amount' if i else 'valueSompi'
        require(inp['previousOutpoint'] == {k: coin[k] for k in ('transactionId', 'index')}
                and entry['amount'] == int(coin[field]) and entry['scriptPublicKey'] == coin['spk']
                and entry['amount'] - sum(o['value'] for o in tx['outputs']) == fee, 'input or fee')
        require([(o['value'], o['scriptPublicKey'], o['covenant']) for o in tx['outputs']]
                == [(int(o[field]), o['spk'], None) for o in outputs], 'ordered outputs')
    print('PASS three-node Full recheck', txid)
replays = [json.loads(line) for line in (tn10 / 'replay.jsonl').read_text().splitlines()]
require(len(replays) == 6 and all(r['status'] == 'PASS' and r['vm'] and r['python'] and r['openssl'] for r in replays), 'TN10 replay')
archived = json.loads((tn10 / 'journal-archived.json').read_bytes())
require(archived['format'] == 'slh-pay-v2-journal-2' and archived['count'] == 2 and all(r['status'] == 'accepted' and r['archived'] for r in archived['records']), 'archived journal')
print('PASS live TN10 three-node Full recheck, offline replay and IndexedDB archive')
print('PASS unsigned candidate consistency. Manifest SHA-256', files[SUMS])
