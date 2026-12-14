"""Emit V2 public templates and unsigned examples for the HTML packer.

No key generation, signing, verification or network access.
"""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import binding
from wallet.transaction import descriptor, make_draft


def emit():
    network = sys.argv[1] if len(sys.argv) > 1 else 'testnet-10'
    pk = (ROOT / 'wallet/fixtures/testnet-10-under1/pk.bin').read_bytes()
    watch, redeem = descriptor(network, pk)
    examples = []
    for total, payment in [('100000000', '40000000'), ('200000000', 'max')]:
        coin = dict(transactionId=bytes(range(32)).hex(), index=2, amount=total, spk=watch['spk'])
        draft = make_draft(coin, '000020' + '11' * 32 + 'ac', watch['spk'], payment, sequence='7', budget=400)
        examples.append(dict(tx=json.dumps(draft), digest=binding.digest(network, draft).hex()))
    print(json.dumps(dict(address=watch['address'], redeem=redeem.hex(), examples=examples)))


if __name__ == '__main__':
    emit()
