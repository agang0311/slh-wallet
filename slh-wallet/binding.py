"""SLH wallet V2: native Kaspa v1, one input, payment and optional change."""

from hashlib import sha256
import re


NETWORKS = ("testnet-10", "mainnet")
NATIVE = "00" * 20


def domain(network):
    if network not in NETWORKS:
        raise ValueError("unsupported network")
    return b"Kaspa/SLH-DSA-SHA2-128s/pay/v2\x00" + network.encode() + b"\x00"


def raw_hex(value, size=None):
    if not isinstance(value, str) or not re.fullmatch(r"(?:[a-fA-F0-9]{2})*", value):
        raise ValueError("expected complete hex bytes")
    raw = bytes.fromhex(value)
    if size is not None and len(raw) != size:
        raise ValueError(f"expected {size} bytes")
    return raw


def uint_string(value, bits):
    if not isinstance(value, str) or not re.fullmatch(r"0|[1-9][0-9]*", value):
        raise ValueError("expected unsigned decimal string")
    n = int(value)
    if n >= 1 << bits:
        raise ValueError(f"value exceeds {bits} bits")
    return n


def spk_hash(value):
    raw = raw_hex(value)
    if len(raw) < 2:
        raise ValueError("SPK must include its two-byte version")
    return sha256(raw).digest()


def digest(network, tx):
    """Return the 32-byte *message* to pure SLH-DSA, context b''."""
    data = bytearray(domain(network))
    if (type(tx['version']) is not int or tx['version'] != 1 or tx['lockTime'] != '0'
            or tx['gas'] != '0' or raw_hex(tx['subnetworkId'], 20) != bytes(20)
            or tx['payload'] != '' or len(tx['inputs']) != 1 or len(tx['outputs']) not in (1, 2)):
        raise ValueError("expected native v1, 1 input, 1 or 2 outputs, zero lockTime/gas and empty payload")
    item, = tx['inputs']
    data += raw_hex(item['transactionId'], 32)
    index = item['index']
    if type(index) is not int or not 0 <= index < 2**32:
        raise ValueError("outpoint index must be a u32")
    # Use 8 bytes for NUM2BIN. Four signed-magnitude bytes would truncate its u32 range.
    data += index.to_bytes(8, 'little')
    data += uint_string(item['sequence'], 64).to_bytes(8, 'little')
    data += uint_string(item['amount'], 63).to_bytes(8, 'little')
    data += spk_hash(item['spk'])
    data.append(len(tx['outputs']))
    for output in tx['outputs']:
        if output.get('covenant') is not None:
            raise ValueError("expected an output without a covenant binding")
        value = uint_string(output['amount'], 63)
        if not value:
            raise ValueError('omit change instead of creating a zero-valued output')
        data += value.to_bytes(8, 'little')
        data += spk_hash(output['spk'])
    return sha256(data).digest()


def prefix(network):
    """Emit a Script fragment. Stack [signature] -> [signature, message]."""
    # Fixed transaction shape is committed by validation, as part of the versioned domain.
    # This is a fragment of a redeem script. Never use it alone as a locking condition.
    code = bytearray.fromhex('b2 51 9d b3 51 9d b5 00 9d b7 00 9d c4 00 9d')
    code += bytes.fromhex('b4 51 53 a5 69')  # 1 <= OpTxOutputCount < 3, VERIFY
    code += bytes([0xb6, 20]) + bytes(20) + bytes([0x88])  # native subnetwork
    tag = domain(network)
    code += bytes([len(tag)]) + tag
    code += bytes.fromhex('00 ba 7e 00 bb 58 cd 7e 00 bd 7e 00 be 58 cd 7e 00 bf a8 7e')
    code += bytes.fromhex('b4 7e')  # CAT actual count, minimally encoded 01 or 02
    for idx in (0x00, 0x51):
        if idx == 0x51:
            code += bytes.fromhex('b4 52 9c 63')  # IF output count == 2
            code += bytes.fromhex('51 c3 00 bf 88')  # change SPK == spent SPK
        code += bytes([idx, 0xd6, 0x4f, 0x9d])  # no output covenant
        # CAT uint64le(amount), CAT sha256(version_as_BE16 || script).
        code += bytes([idx, 0xc2, 0x58, 0xcd, 0x7e, idx, 0xc3, 0xa8, 0x7e])
    code += bytes.fromhex('68 a8')  # ENDIF, SHA256
    return bytes(code)
