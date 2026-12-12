"""Emit Kaspa v2.1 Script for FIPS 205 pure SLH-DSA-SHA2-128s (empty ctx).

verifier(pk) is an embeddable fragment: [signature, message] -> [boolean].
The caller supplies its own transaction-to-message binding. All verification,
including parsing the signature and deriving every address, runs in Script.
See https://doi.org/10.6028/NIST.FIPS.205, algorithms 4, 5, 8, 11, 13, 17,
20 and 24, table 2 and section 11.2.1.
"""

# v2.1.0 crypto/txscript/src/opcodes/mod.rs
IF, ELSE, ENDIF = 0x63, 0x67, 0x68
TO_ALT, FROM_ALT, DROP2 = 0x6B, 0x6C, 0x6D
DROP, DUP, NIP, OVER, PICK = 0x75, 0x76, 0x77, 0x78, 0x79
SWAP, CAT, SUBSTR, SIZE = 0x7C, 0x7E, 0x7F, 0x82
EQUAL, ADD, SUB, MUL, DIV, MOD = 0x87, 0x93, 0x94, 0x95, 0x96, 0x97
BOOLAND, NUMEQUAL, LE, SHA256, NUM2BIN = 0x9A, 0x9C, 0xA1, 0xA8, 0xCD

N, FORS_TREES, FORS_HEIGHT = 16, 14, 12
LAYERS, XMSS_HEIGHT, WOTS_LEN = 7, 9, 35
FORS_BYTES = (1 + FORS_HEIGHT) * N
XMSS_BYTES = (WOTS_LEN + XMSS_HEIGHT) * N
SIG_BYTES = N + FORS_TREES * FORS_BYTES + LAYERS * XMSS_BYTES


def _literal(data):
    if len(data) == 1 and 1 <= data[0] <= 16:
        return bytes([0x50 + data[0]])
    if len(data) == 1 and data[0] == 0x81:
        return b'\x4f'
    if len(data) <= 75:
        return bytes([len(data)]) + data
    if len(data) <= 255:
        return bytes([0x4c, len(data)]) + data
    if len(data) <= 65535:
        return b'\x4d' + len(data).to_bytes(2, 'little') + data
    raise ValueError('oversized generator constant')


def _integer(value):
    # Positive Script integers use little-endian signed magnitude.
    if value == 0:
        return b'\x00'
    width = (value.bit_length() + 8) // 8
    return _literal(value.to_bytes(width, 'little'))


def _pick(depth):
    if depth == 0:
        return bytes([DUP])
    if depth == 1:
        return bytes([OVER])
    return _integer(depth) + bytes([PICK])


def _cat(*parts):
    result = parts[0]
    for part in parts[1:]:
        result = (CAT, result, part)
    return result


def _join_nodes(nodes):
    # A balanced concatenation keeps intermediate byte-copy charges small.
    if len(nodes) == 1:
        return nodes[0]
    mid = len(nodes) // 2
    return (CAT, _join_nodes(nodes[:mid]), _join_nodes(nodes[mid:]))


def _slice(source, start, end):
    return (SUBSTR, source, start, end)


def _hash16(preimage):
    return _slice((SHA256, preimage), 0, N)


def _uint_be(source, offset, length):
    # Append a zero sign byte after reversing. The largest input is 7 bytes.
    return _cat(*[_slice(source, i, i + 1) for i in reversed(range(offset, offset + length))], b'\0')


def _be(value, width):
    return value.to_bytes(width, 'big')


class _Script:
    """Compile small expressions, resolving symbolic stack slots to OP_PICK.

    Integers and bytes are literals, strings refer to the newest matching
    local, and (opcode, args...) describes a single-result operation.
    """

    def __init__(self):
        self.code = bytearray()
        self.slots = ['signature', 'message']

    def ops(self, *codes):
        self.code.extend(codes)

    def expr(self, expr, temporaries=0):
        if isinstance(expr, str):
            depth = self.slots[::-1].index(expr) + temporaries
            self.code.extend(_pick(depth))
        elif isinstance(expr, bytes):
            self.code.extend(_literal(expr))
        elif isinstance(expr, int):
            self.code.extend(_integer(expr))
        else:
            opcode, *args = expr
            for i, arg in enumerate(args):
                self.expr(arg, temporaries + i)
            self.ops(opcode)

    def let(self, name, expr):
        self.expr(expr)
        self.slots.append(name)
        return name

    def keep(self, mark, name):
        """Keep only the top result above the lexical scope starting at mark."""
        count = len(self.slots) - mark - 1
        if count == 1:
            self.ops(NIP)
        elif count > 1:
            self.ops(TO_ALT)
            self.code.extend(bytes([DROP2]) * (count // 2))
            if count % 2:
                self.ops(DROP)
            self.ops(FROM_ALT)
        self.slots[mark:] = [name]

    def big_endian(self, name, value, width, significant):
        # NUM2BIN needs room for the sign. Reverse only significant bytes.
        mark = len(self.slots)
        self.let('little', (NUM2BIN, value, significant + 1))
        parts = [_slice('little', i, i + 1) for i in reversed(range(significant))]
        if width > significant:
            parts.insert(0, bytes(width - significant))
        self.let(name, _cat(*parts))
        self.keep(mark, name)
        return name


def _addresses(s, layer):
    # base = padded PK.seed || layer || tree. The two address families below
    # complete its 22-byte ADRSc with type and the remaining three u32 words.
    width = max(1, (54 - layer * XMSS_HEIGHT + 7) // 8)
    tree_bytes = s.big_endian('tree_bytes', 'tree', 8, width)
    s.let('base', _cat('seed_block', _be(layer, 1), tree_bytes))
    s.big_endian('keypair', 'leaf', 4, 2)


def _path(s, block, first_auth, height, prefix):
    """Extend locals index and node through an authentication path."""
    for level in range(1, height + 1):
        start = first_auth + (level - 1) * N
        mark = len(s.slots)
        s.let('child', 'node')
        s.let('sibling', _slice(block, start, start + N))
        s.expr((MOD, 'index', 2))
        s.ops(IF, SWAP, ENDIF, CAT)
        s.slots[mark:] = ['children']
        s.let('index', (DIV, 'index', 2))
        # Largest FORS leaf index is 14 * 4096 - 1, so two bytes suffice.
        idx = s.big_endian('idx_be', 'index', 4, 2)
        s.let('node', _hash16(_cat(prefix, _be(level, 4), idx, 'children')))


def _fors(s):
    mark = len(s.slots)
    _addresses(s, 0)
    s.let('fors_tree', _cat('base', b'\x03', 'keypair'))
    roots = []
    for i in range(FORS_TREES):
        tree_mark = len(s.slots)
        start = N + i * FORS_BYTES
        s.let('fors_sig', _slice('signature', start, start + FORS_BYTES))
        # Two 12-bit base_2b digits per three octets, most significant first.
        word = _uint_be('digest', 3 * (i // 2) + i % 2, 2)
        digit = (MOD, word, 4096) if i % 2 else (DIV, word, 16)
        s.let('index', (ADD, i << FORS_HEIGHT, digit))
        idx = s.big_endian('idx_be', 'index', 4, 2)
        s.let('node', _hash16(_cat('fors_tree', bytes(4), idx, _slice('fors_sig', 0, N))))
        _path(s, 'fors_sig', N, FORS_HEIGHT, 'fors_tree')
        name = f'fors_root_{i}'
        s.keep(tree_mark, name)
        roots.append(name)
    s.let('root', _hash16(_cat('base', b'\x04', 'keypair', bytes(8), _join_nodes(roots))))
    s.keep(mark, 'root')


def _wots_digits(s):
    digits = []
    for i in range(N):
        octet = s.let('octet', _uint_be('root', i, 1))
        digits.append(s.let(f'digit_{2*i}', (DIV, octet, 16)))
        digits.append(s.let(f'digit_{2*i+1}', (MOD, octet, 16)))
    checksum = 15 * len(digits)
    for digit in digits:
        checksum = (SUB, checksum, digit)
    s.let('checksum', checksum)
    # FIPS algorithm 8 appends the three high nibbles of toByte(csum << 4, 2).
    for i, divisor in enumerate((256, 16, 1)):
        digits.append(s.let(f'check_{i}', (MOD, (DIV, 'checksum', divisor), 16)))
    return digits


def _wots(s):
    mark = len(s.slots)
    digits = _wots_digits(s)
    s.let('wots_hash', _cat('base', b'\0', 'keypair'))
    endpoints = []
    for i, digit in enumerate(digits):
        chain_mark = len(s.slots)
        # Hot loop stack suffix: digit, address through byte 20, chain value.
        # Only the last hash-address byte varies within the chain.
        s.let('start', digit)
        s.let('chain_prefix', _cat('wots_hash', _be(i, 4) + bytes(3)))
        s.let('value', _slice('xmss_sig', i * N, (i + 1) * N))
        for step in range(15):
            s.code.extend(_pick(2) + _integer(step))
            s.ops(LE, IF, OVER)
            s.code.extend(_literal(_be(step, 1)))
            s.ops(CAT, SWAP, CAT, SHA256, 0x00, 0x60, SUBSTR, ENDIF)
        name = f'endpoint_{i}'
        s.keep(chain_mark, name)
        endpoints.append(name)
    s.let('node', _hash16(_cat('base', b'\x01', 'keypair', bytes(8), _join_nodes(endpoints))))
    s.keep(mark, 'node')


def _xmss(s, layer):
    mark = len(s.slots)
    _addresses(s, layer)
    start = N + FORS_TREES * FORS_BYTES + layer * XMSS_BYTES
    s.let('xmss_sig', _slice('signature', start, start + XMSS_BYTES))
    _wots(s)
    s.let('tree_prefix', _cat('base', b'\x02' + bytes(4)))
    s.let('index', 'leaf')
    _path(s, 'xmss_sig', WOTS_LEN * N, XMSS_HEIGHT, 'tree_prefix')
    s.keep(mark, 'root')


def verifier(pk: bytes) -> bytes:
    """Return verifier bytecode for the 32-byte PK.seed || PK.root public key.

    Supply the raw 7856-byte signature and the raw 32-byte message, in that
    order, as stack items. Both incorrect lengths and invalid signatures yield
    false. The fragment consumes both operands and preserves any lower stack.
    """
    if not isinstance(pk, bytes):
        raise TypeError('pk must be bytes')
    if len(pk) != 2 * N:
        raise ValueError('SLH-DSA-SHA2-128s public key must be 32 bytes')
    return _verifier(pk, b'', 32)


def vector_verifier(context: bytes, message_length: int) -> bytes:
    """Pure FIPS 205 test-vector fragment: [pk, signature, message] -> [bool].

    The key is supplied by the witness to exercise the three raw vector inputs.
    This entry point is for conformance tests. Use verifier(pk) for a wallet.
    """
    if not isinstance(context, bytes):
        raise TypeError('context must be bytes')
    if len(context) > 255:
        raise ValueError('pure SLH-DSA context must fit in 255 bytes')
    if type(message_length) is not int or not 0 <= message_length < 1 << 63:
        raise ValueError('message_length must be a nonnegative Script integer')
    return _verifier(None, context, message_length)


def _verifier(pk, context, message_length):
    s = _Script()
    stack_key = pk is None
    if stack_key:
        s.slots.insert(0, 'public_key')
    input_count = len(s.slots)
    s.ops(SWAP, SIZE)
    s.expr(SIG_BYTES)
    s.ops(NUMEQUAL, TO_ALT, SWAP, SIZE)
    s.expr(message_length)
    s.ops(NUMEQUAL, FROM_ALT, BOOLAND)
    if stack_key:
        s.expr('public_key', temporaries=1)
        s.ops(SIZE, NIP)
        s.expr(2 * N)
        s.ops(NUMEQUAL, BOOLAND)
    s.ops(IF)
    frame = bytes([0, len(context)]) + context
    if stack_key:
        seed = s.let('seed', _slice('public_key', 0, N))
        root = s.let('pk_root', _slice('public_key', N, 2 * N))
        root_frame = _cat(root, frame)
        seed_block = _cat(seed, bytes(64 - N))
    else:
        seed, root = pk[:N], pk[N:]
        root_frame = root + frame
        seed_block = seed + bytes(64 - N)
    # H_msg needs only MGF1 block 0: digest[0:21], [21:28], [28:30].
    s.let('r_seed', _cat(_slice('signature', 0, N), seed))
    inner = (SHA256, _cat('r_seed', root_frame, 'message'))
    s.let('digest', (SHA256, _cat('r_seed', inner, bytes(4))))
    s.let('tree', (MOD, _uint_be('digest', 21, 7), 1 << 54))
    s.let('leaf', (MOD, _uint_be('digest', 28, 2), 1 << XMSS_HEIGHT))
    s.let('seed_block', seed_block)
    _fors(s)
    for layer in range(LAYERS):
        if layer:
            s.let('leaf', (MOD, 'tree', 1 << XMSS_HEIGHT))
            s.let('tree', (DIV, 'tree', 1 << XMSS_HEIGHT))
        _xmss(s, layer)
    s.let('valid', (EQUAL, 'root', root))
    s.keep(0, 'valid')
    s.ops(ELSE, DROP2)
    if input_count == 3:
        s.ops(DROP)
    s.ops(0x00, ENDIF)
    return bytes(s.code)
