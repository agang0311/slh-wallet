"""Conservative length interpretation of the pinned V2 success paths. See docs/VM.md."""
from collections import Counter
from hashlib import sha256
import json
from fixtures import HERE, NET, binding, contract, push, p2sh_spk


def require(test):
    if not test:
        raise ValueError('unexpected V2 bytecode, stack or bound')


def parse(code):
    pc = 0
    while pc < len(code):
        op = code[pc]
        pc += 1
        if op <= 0x4e:
            size = op
            if op > 75:
                width = 1 << (op - 76)
                size = int.from_bytes(code[pc:pc+width], 'little')
                pc += width
            data = code[pc:pc+size]
            require(len(data) == size)
            pc += size
            yield op, data
        elif 0x4f <= op <= 0x60 and op != 0x50:
            yield op, bytes([0x81 if op == 0x4f else op - 0x50])
        else:
            yield op, None


class Lengths:
    def __init__(self, outputs):
        self.stack, self.alt = [], []
        self.cost = Counter()
        self.ops = Counter()
        self.outputs = outputs
        self.peak = self.element = 0
        self.branches = Counter()

    def push(self, size, kind, literal=None):
        self.cost[kind] += size
        self.stack.append((size, literal))

    def constant(self):
        _, n = self.stack.pop()
        require(n is not None and 0 <= n <= 7856)
        return n

    def execute(self, code, phase):
        run = True
        nested = []
        s = self.stack
        for op, data in parse(code):
            self.ops[phase] += 1
            if op == 0x63:
                # All IFs except the count test choose the success / maximal arm.
                require(run)
                s.pop()
                nested.append((run, s.copy(), self.alt.copy()))
                run = phase != 'binding' or self.outputs == 2
                self.branches[phase] += 1
            elif op == 0x67:
                require(phase == 'verifier' and len(nested) == 1 and run)
                run = False  # invalid-length ELSE cannot be on a valid spend
            elif op == 0x68:
                run, before, old_alt = nested.pop()
                if nested:  # WOTS step or path SWAP, optional and shape preserving
                    require(before == s and old_alt == self.alt)
            elif not run:
                continue
            elif data is not None:
                # Only literal non-negative indices/sizes may control width or depth.
                n = int.from_bytes(data, 'little') if len(data) <= 2 and (not data or data[-1] < 128) else None
                # A path or WOTS node is always produced via SUBSTR, never a literal.
                self.push(len(data), 'literalOvercharge', n)
            elif op == 0x6b:
                self.alt.append(s.pop())
            elif op == 0x6c:
                s.append(self.alt.pop())
            elif op in (0x69, 0x75):
                s.pop()
            elif op in (0x6d, 0x88, 0x9d):
                s.pop()
                s.pop()
            elif op == 0x77:
                s.pop(-2)
            elif op == 0x7c:
                s[-2], s[-1] = s[-1], s[-2]
            elif op in (0x76, 0x78, 0x79):
                depth = self.constant() if op == 0x79 else int(op == 0x78)
                size, n = s[-1-depth]
                self.push(size, 'copy', n)
            elif op == 0x7e:
                self.push(s.pop()[0] + s.pop()[0], 'cat')
            elif op == 0x7f:
                end, start = self.constant(), self.constant()
                require(0 <= start <= end <= s.pop()[0])
                self.push(end-start, 'substr')
            elif op == 0x82:
                self.push(8, 'numeric')
            elif op in (0x93, 0x94, 0x95, 0x96, 0x97):
                s.pop()
                s.pop()
                self.push(8, 'numeric')
            elif op in (0x87, 0x9a, 0x9c, 0xa1, 0xa5):
                if op == 0xa5:
                    s.pop()
                s.pop()
                s.pop()
                self.push(1, 'comparison')
            elif op in (0xa8, 0xaa):
                size = s.pop()[0]
                self.cost['sha256' if op == 0xa8 else 'blake2b'] += size * (1 if op == 0xa8 else 2)
                self.push(32, 'hashResult')
            elif op == 0xcd:
                width = self.constant()
                require(width <= 8)
                s.pop()
                self.push(width, 'num2bin')
            elif op in (0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xc4):
                self.push({0xb6:20, 0xb4:1}.get(op, 8), 'introspection')
            elif op in (0xba, 0xbb, 0xbd, 0xbe, 0xbf, 0xc2, 0xc3, 0xd6):
                idx = self.constant()
                size = {0xba:32, 0xbf:37, 0xc3:10002 if idx == 0 else 37}.get(op, 8)
                self.push(size, 'introspection')
            else:
                raise ValueError(f'unpriced opcode {op:#x}')
            self.peak = max(self.peak, len(s) + len(self.alt))
            if s:
                self.element = max(self.element, s[-1][0])
        require(not nested and not self.alt and run)


def bound(outputs):
    pk = (HERE.parent / 'slh-wallet/wallet/fixtures/testnet-10-under1/pk.bin').read_bytes()
    redeem = contract(pk)
    require(sha256(redeem).hexdigest() == '6bf17800b20e0819629d33c2c2921893e755b42291cf4c25d581d3e5aae9bffa')
    spk = p2sh_spk(redeem)[2:]
    witness = push(bytes(7856)) + push(redeem)
    meter = Lengths(outputs)
    phases = {}

    def charge(code, name):
        start = sum(meter.cost.values())
        meter.execute(code, name)
        phases[name] = sum(meter.cost.values()) - start

    require(len(spk) == 35 and len(witness) == 89623)
    charge(witness, 'witness')
    saved = meter.stack.copy()
    charge(spk, 'p2sh')
    require(meter.stack[-1][0] == 1)
    meter.stack = saved[:-1]
    prefix = binding.prefix(NET)
    charge(prefix, 'binding')
    require([v[0] for v in meter.stack] == [7856, 32])
    charge(redeem[len(prefix):], 'verifier')
    require(meter.stack == [(1, None)])
    require(meter.branches == {'binding':1, 'verifier':1 + 14*12 + 7*9 + 7*35*15})
    units = sum(phases.values())
    require(meter.peak <= 244 and meter.element <= 1_000_000 and sum(meter.ops.values()) <= 1_000_000)
    require(units <= 4_009_999)
    return dict(outputs=outputs, upperUnits=units, coveringCBU=units//10000, marginUnits=4009999-units,
                byPhase=phases, byCharge=meter.cost, parsed=meter.ops, branches=meter.branches,
                peakCombinedStack=meter.peak, largestElement=meter.element, status='PASS')


if __name__ == '__main__':
    for n in (1, 2):
        print(json.dumps(bound(n)))
