"""Build and sign the experimental binding.digest transaction DTO."""
import copy

import binding

from .script import p2sh_spk, push, query_address


SIGNING_NETWORKS = ('testnet-10',)
DEFAULT_FEE = '20000000'
NOTICE = 'EXPERIMENTAL / TESTNET-10 ONLY / MANUAL OFFLINE EXPORT (NO AUTO-BROADCAST)'
MAINNET_NOTICE = 'EXPERIMENTAL / OFFLINE KEY-DERIVATION ONLY / MAINNET SIGNING AND FUNDING PROHIBITED'


def status_for(network):
    if network == 'testnet-10':
        return NOTICE
    if network == 'mainnet':
        return MAINNET_NOTICE
    raise ValueError('unsupported network')


def uint(value, bits, name):
    if type(value) is not int or not 0 <= value < (1 << bits):
        raise ValueError(f'{name} must be uint{bits}')
    return value


def amount(value):
    n = binding.uint_string(value, 63)
    if n > 29_000_000_000 * 100_000_000:  # rusty-kaspa MAX_SOMPI
        raise ValueError('amount exceeds MAX_SOMPI')
    return n


def hexbytes(value, length=None):
    return binding.raw_hex(value, length)


def spk_bytes(value):
    raw = hexbytes(value)
    if len(raw) < 3:
        raise ValueError('expected version-prefixed, nonempty SPK')
    return raw


def descriptor(network, pk):
    import scriptgen
    status = status_for(network)
    if type(pk) is not bytes or len(pk) != 32:
        raise ValueError('expected SLH-DSA-SHA2-128s public key')
    verifier = scriptgen.verifier(pk)
    if not isinstance(verifier, bytes) or not verifier:
        raise ValueError('missing verifier bytecode')
    redeem = binding.prefix(network) + verifier
    spk = p2sh_spk(redeem)
    watch = {'status': status, 'experimental': True, 'network': network, 'contract': 'slh-pay-v2',
             'address': query_address(network, spk), 'pk': pk.hex(), 'spk': spk.hex()}
    return watch, redeem


def make_draft(utxo, recipient, change_spk, payment, fee=DEFAULT_FEE, sequence='0', budget=0):
    total, cost = amount(utxo['amount']), amount(fee)
    if payment == 'max':
        if total <= cost:
            raise ValueError('input must exceed the fee')
        payment = str(total - cost)
    pay = amount(payment)
    change = total - pay - cost
    if pay == 0 or cost == 0 or change < 0:
        raise ValueError('positive payment and fee must fit the selected input')
    if spk_bytes(utxo['spk']) != spk_bytes(change_spk):
        raise ValueError('UTXO script does not belong to this wallet')
    spk_bytes(recipient)
    txin = {'transactionId': hexbytes(utxo['transactionId'], 32).hex(),
            'index': uint(utxo['index'], 32, 'index'), 'sequence': sequence,
            'amount': utxo['amount'], 'spk': utxo['spk'], 'signatureScript': '',
            'computeBudget': uint(budget, 16, 'computeBudget')}
    binding.uint_string(sequence, 64)
    outputs = [{'amount': payment, 'spk': recipient, 'covenant': None}]
    if change:
        outputs.append({'amount': str(change), 'spk': change_spk, 'covenant': None})
    return {'version': 1, 'lockTime': '0', 'subnetworkId': '00' * 20, 'gas': '0', 'payload': '',
            'inputs': [txin], 'outputs': outputs}


def check_draft(network, tx, own_spk):
    digest = binding.digest(network, tx)
    if set(tx) != {'version', 'lockTime', 'subnetworkId', 'gas', 'payload', 'inputs', 'outputs'}:
        raise ValueError('unexpected transaction field')
    item, = tx['inputs']
    if item.keys() - {'transactionId', 'index', 'amount', 'sequence', 'spk', 'signatureScript', 'computeBudget'}:
        raise ValueError('unexpected input field')
    if item.get('signatureScript', '') != '':
        raise ValueError('expected an unsigned draft')
    if 'computeBudget' in item:
        uint(item['computeBudget'], 16, 'computeBudget')
    if spk_bytes(item['spk']) != own_spk or (len(tx['outputs']) == 2 and spk_bytes(tx['outputs'][1]['spk']) != own_spk):
        raise ValueError('input and change must match the recovered key and redeem script')
    total = amount(item['amount'])
    for out in tx['outputs']:
        if set(out) != {'amount', 'spk', 'covenant'} or out['covenant'] is not None:
            raise ValueError('expected a plain output')
        spk_bytes(out['spk'])
        value = amount(out['amount'])
        if value == 0:
            raise ValueError('payment and change must be positive')
        total -= value
    if total <= 0:
        raise ValueError('implied fee must be positive')
    return digest


def sign_draft(network, tx, pk, signer, verify):
    if network not in SIGNING_NETWORKS:
        raise ValueError('wallet signing policy authorizes testnet-10 only')
    watch, redeem = descriptor(network, pk)
    digest = check_draft(network, tx, bytes.fromhex(watch['spk']))
    sig = signer(digest)
    if len(sig) != 7856 or not verify(pk, sig, digest):
        raise ValueError('SLH-DSA signature failed local verification')
    signed = copy.deepcopy(tx)
    signed['inputs'][0]['signatureScript'] = (push(sig) + push(redeem)).hex()
    return {**watch, 'unsigned': tx, 'digest': digest.hex(), 'signature': sig.hex(),
            'redeemScript': redeem.hex(), 'signed': signed}
