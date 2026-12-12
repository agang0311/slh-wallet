"""Ephemeral, offline Linux fixtures. Never write keys or witnesses to files."""
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'slh-wallet'))
import binding
import scriptgen
from wallet.script import p2sh_spk, push

NET = 'testnet-10'
SPKI = bytes.fromhex('3030300b0609608648016503040314032100')
RECIPIENT = '000020' + '34' * 32 + 'ac'


@contextmanager
def memory(data):
    with os.fdopen(os.memfd_create('synthetic'), 'wb') as f:
        f.write(data)
        f.flush()
        f.seek(0)
        yield f.fileno()


def keypair():
    sk = subprocess.check_output(['openssl', 'genpkey', '-algorithm', 'SLH-DSA-SHA2-128s'])
    public = subprocess.check_output(['openssl', 'pkey', '-pubout', '-outform', 'DER'], input=sk)
    if len(public) != len(SPKI) + 32 or not public.startswith(SPKI):
        raise ValueError('unexpected SLH-DSA SPKI')
    return sk, public[len(SPKI):]


def sign(sk, msg):
    with memory(msg) as m:
        return subprocess.check_output(['openssl', 'pkeyutl', '-sign', '-rawin', '-inkey',
                                        '/dev/stdin', '-in', f'/proc/self/fd/{m}'], input=sk, pass_fds=(m,))


def verify(pk, sig, msg):
    with memory(msg) as m, memory(sig) as s:
        p = subprocess.run(['openssl', 'pkeyutl', '-verify', '-rawin', '-pubin', '-keyform', 'DER',
                            '-inkey', '/dev/stdin', '-in', f'/proc/self/fd/{m}', '-sigfile', f'/proc/self/fd/{s}'],
                           input=SPKI + pk, pass_fds=(m, s), capture_output=True)
        if p.returncode == 1 and b'Verification Failure' in p.stdout:
            return False
        p.check_returncode()
        return True


def contract(pk):
    return binding.prefix(NET) + scriptgen.verifier(pk)


def draft(redeem, n, two):
    own = p2sh_spk(redeem).hex()
    amount = 90_000_000 + n
    i = dict(transactionId=sha256(f'synthetic utxo {n}'.encode()).hexdigest(), index=n,
             amount=str(amount), sequence=str(2**64-1), spk=own, signatureScript='', computeBudget=400)
    outputs = [dict(amount=str(amount - 20_000_000 - (30_000_000 if two else 0)), spk=RECIPIENT, covenant=None)]
    if two:
        outputs.append(dict(amount='30000000', spk=own, covenant=None))
    return dict(version=1, lockTime='0', gas='0', subnetworkId=binding.NATIVE, payload='', inputs=[i], outputs=outputs)


def attach(tx, redeem, sig):
    tx['inputs'][0]['signatureScript'] = (push(sig) + push(redeem)).hex()
    return tx


def probe(tx):
    p = subprocess.run([HERE / 'vm-probe', 'check', '-'], input=json.dumps(tx).encode(), capture_output=True)
    if p.returncode not in (0, 1):
        raise RuntimeError(f'vm-probe exit {p.returncode}')
    result = json.loads(p.stdout)
    if result['ok'] != (p.returncode == 0):
        raise RuntimeError('inconsistent probe result')
    return result
