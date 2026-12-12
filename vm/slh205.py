"""FIPS 205 SLH-DSA-SHA2-128s, external pure verification (Algorithms 20, 25)."""
from collections import Counter
from hashlib import sha256
from hmac import compare_digest

N, K, A, D, HP = 16, 14, 12, 7, 9
WOTS_LEN = 35
PK_BYTES = 2 * N
SIG_BYTES = N * (1 + K * (A + 1) + D * (WOTS_LEN + HP))
WOTS_HASH, WOTS_PK, TREE, FORS_TREE, FORS_ROOTS = range(5)


def address(layer, tree, kind, keypair=0, height=0, index=0):
    """22-byte ADRSc. The last two words also encode WOTS chain and step."""
    return (bytes([layer]) + tree.to_bytes(8, 'big') + bytes([kind]) +
            keypair.to_bytes(4, 'big') + height.to_bytes(4, 'big') + index.to_bytes(4, 'big'))


class Hashes:
    def __init__(self, seed):
        self.counts = Counter()
        self.prefix = seed + bytes(64 - N)

    def tweak(self, component, addr, value):
        self.counts[component] += 1
        return sha256(self.prefix + addr + value).digest()[:N]

    def digest_message(self, r, pk, msg, context):
        self.counts['h_msg.inner'] += 1
        inner = sha256(r + pk + bytes([0, len(context)]) + context)
        inner.update(msg)
        self.counts['h_msg.mgf1'] += 1
        # 30 bytes fit in MGF1-SHA256 block 0 (FIPS 205, section 11.2).
        digest = sha256(r + pk[:N] + inner.digest() + bytes(4)).digest()
        md = int.from_bytes(digest[:21], 'big')
        tree = int.from_bytes(digest[21:28], 'big') % (1 << (HP * (D - 1)))
        leaf = int.from_bytes(digest[28:30], 'big') % (1 << HP)
        return md, tree, leaf


class Blocks:
    def __init__(self, signature):
        self.signature = signature
        self.offset = 0

    def take(self):
        start = self.offset
        self.offset += N
        return self.signature[start:self.offset]


def auth_root(hashes, blocks, node, index, height, layer, tree, kind, keypair, component):
    for level in range(1, height + 1):
        sibling = blocks.take()
        pair = sibling + node if index & 1 else node + sibling
        index >>= 1
        node = hashes.tweak(component, address(layer, tree, kind, keypair, level, index), pair)
    return node


def fors_pk(hashes, blocks, md, tree, leaf):
    roots = bytearray()
    for i in range(K):
        # base_2b reads the most significant bits first, including across octets.
        local_index = (md >> ((K - 1 - i) * A)) % (1 << A)
        index = (i << A) + local_index
        node = hashes.tweak('fors.f', address(0, tree, FORS_TREE, leaf, 0, index), blocks.take())
        roots.extend(auth_root(hashes, blocks, node, index, A, 0, tree, FORS_TREE, leaf, 'fors.h'))
    return hashes.tweak('fors.t', address(0, tree, FORS_ROOTS, leaf), roots)


def wots_pk(hashes, blocks, msg, layer, tree, leaf):
    digits = [digit for octet in msg for digit in (octet >> 4, octet & 15)]
    checksum = sum(15 - digit for digit in digits)
    digits.extend([(checksum >> shift) & 15 for shift in (8, 4, 0)])
    endpoints = bytearray()
    for chain, digit in enumerate(digits):
        value = blocks.take()
        for step in range(digit, 15):
            addr = address(layer, tree, WOTS_HASH, leaf, chain, step)
            value = hashes.tweak('wots.f', addr, value)
        endpoints.extend(value)
    return hashes.tweak('wots.t', address(layer, tree, WOTS_PK, leaf), endpoints)


def verify_counted(pk: bytes, signature: bytes, message: bytes, context: bytes = b''):
    """Return (valid, SHA-256 evaluation counts). Each call owns its counters."""
    if len(pk) != PK_BYTES or len(signature) != SIG_BYTES or len(context) > 255:
        return False, {}
    hashes = Hashes(pk[:N])
    blocks = Blocks(signature)
    md, tree, leaf = hashes.digest_message(blocks.take(), pk, message, context)
    root = fors_pk(hashes, blocks, md, tree, leaf)
    for layer in range(D):
        node = wots_pk(hashes, blocks, root, layer, tree, leaf)
        root = auth_root(hashes, blocks, node, leaf, HP, layer, tree, TREE, 0, 'xmss.h')
        leaf = tree % (1 << HP)
        tree >>= HP
    assert blocks.offset == SIG_BYTES
    return compare_digest(root, pk[N:]), dict(hashes.counts)


def verify(pk: bytes, signature: bytes, message: bytes, context: bytes = b'') -> bool:
    return verify_counted(pk, signature, message, context)[0]
