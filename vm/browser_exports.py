"""Cross-check only the two synthetic exports from tools/browser/desktop.mjs."""
from pathlib import Path
import json
import sys
from fixtures import HERE, NET, binding, contract, p2sh_spk, probe, push, verify
from slh205 import verify as python_verify
from test_vm import cross, failed, limits


def require(condition):
    if not condition:
        raise ValueError('browser export comparison failed')


def main(directory):
    require(directory.is_dir() and not directory.stat().st_mode & 0o077)
    ref = (HERE.parent / 'slh-wallet/wallet/fixtures/testnet-10-under1/pk.bin').read_bytes()
    template = contract(ref)
    slots = [template.index(ref[i:i+16]) for i in (0, 16)]
    rows = []
    for name, total, amounts in [('two-output', '100000000', ['30000000', '50000000']),
                                  ('single-output', '55000000', ['35000000'])]:
        path = directory / (name + '.signed.json')
        require(path.is_file() and not path.is_symlink() and path.stat().st_size < 1048576)
        tx = json.loads(path.read_bytes())
        i, = tx['inputs']
        raw = bytes.fromhex(i['signatureScript'])
        sig, script = raw[3:7859], raw[7864:]
        pk = b''.join(script[n:n+16] for n in slots)
        require(len(pk) == 32 and pk != ref and len(raw) == 89623)
        require(raw == push(sig) + push(contract(pk)) and i['spk'] == p2sh_spk(script).hex())
        require(i['computeBudget'] == 400 and i['amount'] == total)
        require([o['amount'] for o in tx['outputs']] == amounts)
        msg = binding.digest(NET, tx)
        require(verify(pk, sig, msg) and python_verify(pk, sig, msg))
        result = probe(tx)
        used = result['inputs'][0]['usedUnits']
        require(result['ok'] and result['vmOk'] and 0 < used <= limits[len(amounts)])
        rows.append((name, pk, sig, msg, True, tx, result))
        print(json.dumps(dict(case=name, status='PASS', outputs=len(amounts), budget=400,
                              units=used, mass=result['mass'], python=True, openssl=True, vm=True)))
    require(rows[0][1] == rows[1][1] and rows[0][3] != rows[1][3])
    cross(rows)
    require(not failed)
    print(json.dumps(dict(status='PASS', exports=len(rows), sameKey=True)))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
