"""Check staged candidate bytes, negative controls and corresponding audit evidence."""
from zipfile import ZipFile
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import shutil
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent / 'release'))
from candidate import snapshot
from common import HTML, ROOT, digest, require
from verify import SUMS, manifest, verify

base = ROOT / 'evidence'
out = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else base / 'supply/candidate-v011'
dist = out / 'dist'
read = lambda path: json.loads(path.read_bytes())
info = read(out / 'build-info.json')
inputs = manifest(snapshot())
require(inputs == (out / 'inputs.sha256').read_bytes() and digest(inputs) == info['inputs_sha256'], 'input mismatch')
files = {p.name: digest(p.read_bytes()) for p in dist.iterdir()}
require(info['reproducibility'] == 'PASS' and info['builds'] == [files,files], 'build mismatch')
for index in (1,2):
    log = (out / f'build-{index}.log').read_text().splitlines()
    require('# pass 38' in log and '# fail 0' in log and '# skipped 0' in log, 'test totals')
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
for name, status in [('desktop','PASS'), ('candidate-desktop','PASS'), ('android-file','PASS'), ('android-content','FAIL')]:
    report = read(base / 'local' / (name+'.json'))
    require(report['sha256'] == {page:files[page] for page in HTML} and report['status'] == status, name)
    if 'desktop' in name:
        require(report['passed']==31 and report['mock']['submissions']==report['mock']['denied']==0, name)
    print(name, status, 'on matching HTML')
for name, page, status in [('android-download',HTML[0],'FAIL'),('tn10-read',HTML[1],'PASS'),('candidate-tn10-read',HTML[1],'PASS')]:
    report = read(base / 'local' / (name+'.json'))
    require(report['sha256']==files[page] and report['status']==status, name)
    print(name, status, 'on matching HTML')
reviewed = read(base / 'supply/reviewed/build-info.json')
require(reviewed['inputs_sha256'] == digest(inputs) and reviewed['builds'] == [files,files], 'reviewed build mismatch')
original = read(base / 'supply/candidate/build-info.json')
for page in HTML:
    require(all(files[page] == build[page] for build in original['builds']), 'live-tested HTML changed')
with ZipFile(dist / 'slh-wallet-tn10.zip') as archive:
    require(archive.read('LICENSE') == (ROOT / 'LICENSE').read_bytes() and archive.read('LICENSE').startswith(b'MIT License\n'), 'project license')
for name in HTML:
    page = (dist / name).read_bytes()
    require(all(marker in page for marker in [b'@noble/ciphers/LICENSE',b'@noble/post-quantum/LICENSE',b'@noble/hashes/LICENSE',b'qr/LICENSE-MIT',b'qr/LICENSE\n',b'Copyright (c) 2022-2024 Kaspa developers']), 'third-party notice')
print('PASS MIT archive license and third-party notices')
moto = base / 'moto'
native, signs, modes = (read(moto / file) for file in ('native.json','sign-extended.json','modes.json'))
for report in (native, signs, modes):
    require(report['status']=='PASS' and report['browser']=='Chrome/'+read(moto / 'chrome-apk.json')['version'], 'Chrome version')
require(native['removedDisposableDownload'] and native['scheme']==signs['scheme']=='content:', 'native file')
for key,name in zip(('cold','hot','combined'),HTML):
    require(native['sha256'][key] == files[name] == (signs['sha256'] if key=='cold' else modes['sha256'][key]), 'Chrome hash')
for group, count in [(native['checks'],9),(signs['checks'],19),(modes['checks']['hot'],5),(modes['checks']['combined'],6)]:
    require(len(group)==count and all(value is True for value in group.values()), 'Chrome checks')
require('submitTransaction' not in modes['methods'], 'unexpected mobile submission')
print('PASS Chrome 39 checks including native vault cycle and simulated RPC')
follow = base / 'followup'
nodes = read(follow / 'repeat.json')['nodes']
require(len({node['node'] for node in nodes}) == 3, 'three distinct endpoints required')
funding = read(follow / 'funding.json')
for i in (0,1,2):
    if i:
        spend = read(follow / f'spend-{i}-accepted.json')
        require(spend['accepted'] and spend['vm']['ok'] and len(spend['nodes']) >= 2, 'TN10 status')
        for kind, pin in spend['pins'].items():
            require(files[f'slh-wallet-{kind}.html'] == pin, 'live pin')
        host = spend['nodes'][0]['url'].split('/')[2]
        original = read(follow / f'spend-{i}-{host}.json')['tx']
        txid, accepting = spend['txid'], spend['accepting']
        coin, outputs, fee = spend['input'], spend['outputs'], int(spend['feeSompi'])
    else:
        txid, accepting = funding['txid'], funding['primaryVerification']['acceptingBlock']
        coin, outputs, fee = funding['input'], funding['outputs'], int(funding['feeSompi'])
    for node in nodes:
        host = node['node'].split('/')[2]
        full = read(follow / f'repeat-{host}-{i}.json')
        row, header, tx = node['rows'][i], full['chainBlockHeader'], full['acceptedTransaction']
        require(node['status']=='PASS' and node['remainingEntries']==0 and node['info']['networkId']=='testnet-10'
                and full['url']==node['node'] and full['query']['dataVerbosityLevel']=='Full'
                and row['txid']==txid==tx['verboseData']['transactionId'] and row['accepting']==accepting==header['hash']
                and row['acceptingDaa']==header['daaScore'] and row['acceptingBlueScore']==header['blueScore'], 'TN10 recheck')
        inp, = tx['inputs']
        entry = inp['verboseData']['utxoEntry']
        field = 'amount' if i else 'valueSompi'
        require(inp['previousOutpoint']=={k:coin[k] for k in ('transactionId','index')}
                and entry['amount']==int(coin[field]) and entry['scriptPublicKey']==coin['spk']
                and entry['amount']-sum(o['value'] for o in tx['outputs'])==fee, 'input or fee')
        require([(o['value'],o['scriptPublicKey'],o['covenant']) for o in tx['outputs']]
                ==[(int(o[field]),o['spk'],None) for o in outputs], 'ordered outputs')
        if i:
            require(all(inp[k]==v for k,v in original['inputs'][0].items())
                    and all(tx[k]==v for k,v in original.items() if k not in ('inputs','outputs'))
                    and tx['verboseData']['computeMass']==spend['vm']['mass']['compute'], 'accepted transaction')
    print('PASS three-node Full recheck', txid)
for name, count in [('tests',144),('rerun',144),('candidate-exports',6),('browser-exports',6)]:
    *rows, summary = [json.loads(line) for line in (base / 'vm' / (name+'.jsonl')).read_text().splitlines()]
    require(len(rows)==count and all(r['status']=='PASS' for r in [*rows,summary]), name)
    print('PASS', name, count, 'records')
print('PASS unsigned candidate consistency checks. Manifest SHA-256',files[SUMS])
