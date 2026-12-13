"""Audit only the two local N2/N3 log sets. Run with python3 -B check.py."""
from collections import Counter
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if not __debug__:
    raise SystemExit('Run without -O')


def read(folder, name):
    return [json.loads(line) for line in (folder / name).read_text().splitlines()]


bounds = read(ROOT, 'bounds.jsonl')
assert bounds == read(ROOT / 'first', 'bounds.jsonl')
assert [b['outputs'] for b in bounds] == [1, 2]
for b, upper in zip(bounds, (2588986, 2589626), strict=True):
    assert b['status'] == 'PASS'
    assert upper == b['upperUnits'] == sum(b['byPhase'].values()) == sum(b['byCharge'].values())
    assert b['coveringCBU'] == upper // 10000 == 258
    assert b['marginUnits'] == 400 * 10000 + 9999 - upper > 0
    assert b['branches'] == {'binding': 1, 'verifier': 1 + 14*12 + 7*9 + 7*35*15}
    assert b['peakCombinedStack'] == 126 and b['largestElement'] == 81759
    assert sum(b['parsed'].values()) == 74683
    print(f"outputs={b['outputs']} upper={upper} coveringCBU=258 margin={b['marginUnits']} PASS")

for folder in (ROOT / 'first', ROOT):
    *rows, summary = read(folder, 'tests.jsonl')
    cases = {r['case']: r for r in rows}
    assert len(rows) == len(cases) == 144 and all(r['status'] == 'PASS' for r in rows)
    assert summary == {'status': 'PASS', 'passed': 144, 'failures': []}
    stages = Counter(r.get('stage', 'comparison') for r in rows)
    assert stages == {'vm': 90, 'covenants': 2, 'fixture': 7, 'comparison': 45}
    print(folder.relative_to(ROOT) / 'tests.jsonl', '144/144 PASS', dict(stages))
    vm = [r for r in rows if r.get('stage') == 'vm']
    for kind, ok, rejected in [('V2', 23, 43), ('historical vector fragment', 1, 7), ('P2SH micro', 5, 11)]:
        assert Counter(r['vmOk'] for r in vm if r['kind'] == kind) == {True: ok, False: rejected}
        print(f'  {kind} vmOk={ok} rejected={rejected}')
    successful = [r for r in vm if r['kind'] == 'V2' and r['vmOk']]
    for r in successful:
        assert 0 < r['units'] <= min(r['limit'], bounds[0]['upperUnits'])
        assert r['coveringCBU'] == r['units'] // 10000
    mass = [r['case'] for r in successful if not (r['mass']['storageMatches'] and r['mass']['withinBlockLimits'])]
    assert set(mass) == {'budget_65535', 'storage_delta_-1', 'storage_delta_1', 'storage_limit_21832159', 'storage_limit_19780952'}
    print('  script success with mass rejection', mass)
    ref = cases['key0_index127_sequence18446744073709551615_amount90000000']
    n = ref['coveringCBU']
    assert ref['limit'] == 4009999 and cases[f'budget_{n}']['units'] == ref['units']
    assert cases[f'budget_{n}']['vmOk'] and not cases[f'budget_{n-1}']['vmOk']
    assert cases[f'budget_{n-1}']['error'].startswith('ExceededCommittedScriptUnits')
    peak = max(successful, key=lambda r: r['units'])
    print(f"  units={ref['units']} acceptedCBU={n} rejectedCBU={n-1} maxObserved={peak['units']} case={peak['case']}")
