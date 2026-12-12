"""Kaspa v0 script public keys and read-only address encoding."""
import hashlib


PREFIX = {'testnet-10': 'kaspatest', 'mainnet': 'kaspa'}
CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
GENERATORS = (0x98f2bc8e61, 0x79b76d99e2, 0xf33e5fb3c4, 0xae2eabe2a8, 0x1e4f43e470)


def _checksum(prefix, digits):
    c = 1
    for digit in [ord(ch) & 31 for ch in prefix] + [0] + digits + [0] * 8:
        high = c >> 35
        c = ((c & 0x07ffffffff) << 5) ^ digit
        for bit, g in enumerate(GENERATORS):
            if high & (1 << bit):
                c ^= g
    return c ^ 1


def _digits(data):
    pad = (-len(data) * 8) % 5
    n = int.from_bytes(data, 'big') << pad
    return [(n >> shift) & 31 for shift in range(len(data)*8 + pad - 5, -1, -5)]


def _encode(prefix, payload):
    digits = _digits(payload)
    checksum = _checksum(prefix, digits).to_bytes(5, 'big')
    return prefix + ':' + ''.join(CHARSET[d] for d in digits + _digits(checksum))


def p2sh_spk(redeem):
    return b'\x00\x00\xaa\x20' + hashlib.blake2b(redeem, digest_size=32).digest() + b'\x87'


def query_address(network, spk):
    if len(spk) != 37 or spk[:4] != b'\x00\x00\xaa\x20' or spk[-1] != 0x87:
        raise ValueError('expected version-prefixed P2SH script')
    return _encode(PREFIX[network], b'\x08' + spk[4:-1])


def recipient_spk(network, address):
    prefix, _, text = address.partition(':')
    if prefix != PREFIX[network] or len(text) not in (61, 63):
        raise ValueError('invalid address length or network prefix')
    n = 0
    for char in text[:-8]:
        n = (n << 5) | CHARSET.index(char)
    nbits = 5 * (len(text) - 8)
    payload = (n >> (nbits % 8)).to_bytes(nbits // 8, 'big')
    if _encode(prefix, payload) != address:
        raise ValueError('invalid address checksum or padding')
    kind, data = payload[0], payload[1:]
    if kind == 0 and len(data) == 32:
        return b'\x00\x00\x20' + data + b'\xac'
    if kind == 1 and len(data) == 33:
        return b'\x00\x00\x21' + data + b'\xab'
    if kind == 8 and len(data) == 32:
        return b'\x00\x00\xaa\x20' + data + b'\x87'
    raise ValueError('invalid address version or payload')


def push(data):
    size = len(data)
    if size == 1 and 1 <= data[0] <= 16:
        return bytes([0x50 + data[0]])
    if data == b'\x81':
        return b'\x4f'
    if size <= 75:
        return bytes([size]) + data
    for opcode, width in [(0x4c, 1), (0x4d, 2), (0x4e, 4)]:
        if size < (1 << (8 * width)):
            return bytes([opcode]) + size.to_bytes(width, 'little') + data
    raise ValueError('data exceeds PUSHDATA4 length')
