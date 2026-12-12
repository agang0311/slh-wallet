"""Read-only offline replay of the exact selected-chain transactions. No wallet secrets."""
from pathlib import Path
from hashlib import sha256
import json
import sys
root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'vm'))
from fixtures import HERE, NET, binding, contract, p2sh_spk, probe, push, verify
from slh205 import verify as python_verify
from wallet.script import query_address


def check(ok):
    if not ok:
        raise ValueError('candidate / chain mismatch')


def read(name):
    return json.loads((root / 'evidence/followup' / (name + '.json')).read_text())


def digest(data):
    return sha256(data).hexdigest()


wallet, funding = read('identity'), read('funding')
ref = (HERE.parent / 'slh-wallet/wallet/fixtures/testnet-10-under1/pk.bin').read_bytes()
slots = [contract(ref).index(ref[n:n+16]) for n in (0, 16)]
previous = funding['txid']
for n in (1, 2):
    meta = read(f'spend-{n}-accepted')
    check(meta['accepted'] and len({node['url'] for node in meta['nodes']}) >= 2)
    check(meta['input']['transactionId'] == previous and meta['input']['index'] == n-1)
    check(meta['max'] == (n == 2) and meta['recipient'] == funding['fromAddress'])
    for mode, pin in meta['pins'].items():
        check(digest((root / 'evidence/supply/candidate-v011/dist' / f'slh-wallet-{mode}.html').read_bytes()) == pin)
    for node in meta['nodes']:
        host = node['url'].split('/')[2]
        record = read(f'spend-{n}-{host}')
        check(record['accepting'] == meta['accepting'] and record['txid'] == meta['txid'])
        tx = record['tx']
        coin, = record['inputs']
        i, = tx['inputs']
        check(i['previousOutpoint'] == dict(transactionId=previous, index=n-1))
        check(coin['spk'] == wallet['spk'] and coin['value'] == int(meta['input']['amount']))
        check(i['computeBudget'] == 400 and coin['covenantId'] is None)
        raw = bytes.fromhex(i['signatureScript'])
        sig, script = raw[3:7859], raw[7864:]
        pk = b''.join(script[k:k+16] for k in slots)
        check(raw == push(sig)+push(contract(pk)) and len(raw) == 89623)
        check(digest(sig) == meta['signatureSHA256'] and digest(script) == meta['redeemSHA256'])
        check(query_address(NET, p2sh_spk(script)) == wallet['address'])
        outs = [dict(amount=str(o['value']), spk=f"{o['scriptPublicKey']['version']:04x}"+o['scriptPublicKey']['script'], covenant=o['covenant']) for o in tx['outputs']]
        check(outs == meta['outputs'] and outs[0]['spk'] == funding['input']['spk'] and outs[0]['amount'] == '30000000')
        fee = coin['value'] - sum(int(o['amount']) for o in outs)
        check(fee == 20000000 and coin['value'] <= 100000000)
        signed = dict(version=tx['version'], lockTime=str(tx['lockTime']), gas=str(tx['gas']), payload=tx['payload'],
                      subnetworkId=tx['subnetworkId'], outputs=outs, inputs=[dict(**i['previousOutpoint'], sequence=str(i['sequence']),
                      signatureScript=i['signatureScript'], computeBudget=i['computeBudget'], amount=str(coin['value']), spk=coin['spk'])])
        msg = binding.digest(NET, signed)
        check(msg.hex() == meta['digest'] and verify(pk,sig,msg) and python_verify(pk,sig,msg))
        result = probe(dict(**signed, storageMass=str(tx['storageMass'])))
        check(result['ok'] and result['vmOk'] and result['txId'] == meta['txid'] and result['mass'] == meta['vm']['mass'])
        check(result['inputs'][0]['usedUnits'] == meta['vm']['inputs'][0]['usedUnits'])
        print(json.dumps(dict(status='PASS', node=host, txid=result['txId'], feeSompi=str(fee), units=result['inputs'][0]['usedUnits'],
                              mass=result['mass'], python=True, openssl=True, vm=True)))
    previous = meta['txid']
