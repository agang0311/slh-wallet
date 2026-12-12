"""Check saved non-secret measurements, including order statistics and static caps."""
from collections import Counter
import json
from bound import bound, require
from fixtures import HERE

EVIDENCE = HERE.parent / 'evidence/vm'


def read(name):
    return [json.loads(line) for line in (EVIDENCE / name).read_text().splitlines()]


def quantiles(values):
    ordered = sorted(values)
    require(len(values) == 1000)
    return dict(zip(('min','p50','p90','p95','p99','max'),
                    (ordered[i] for i in (0,499,899,949,989,999)), strict=True))


def audit():
    bounds = [bound(n) for n in (1,2)]
    require(read('bounds.jsonl') == bounds)
    for name in ('samples.jsonl','recheck.jsonl'):
        data = read(name)
        summary = data[-1]
        require(data[0]['samples']==summary['uniqueSignatures']==summary['passed']==1000)
        require(summary['failures']==[] and summary['status']=='PASS')
        require(data[10]['verifiedOpenSSLAndPython']==1000)
        rows = data[11:-1]
        for n, row in enumerate(rows):
            require(row['n']==n and row['outputs']==1+n%2 and row['keyIndex']==(n//2)%4)
            require(row['status']=='PASS' and row['error'] is None)
            require(0 < row['units'] <= bounds[n%2]['upperUnits'] <= 4009999)
            require(row['cbu']==row['units']//10000 and 0 <= row['wots'] <= 3675)
        for key, field in [('units','units'),('cbu','coveringCBU')]:
            require(quantiles([r[key] for r in rows])==summary[field])
        print(json.dumps(dict(log=name, **summary)))
    *cases, summary = read('tests.jsonl')
    require(summary == dict(status='PASS', passed=len(cases), failures=[]))
    require(len({c['case'] for c in cases})==len(cases) and all(c['status']=='PASS' for c in cases))
    print(json.dumps(dict(log='tests.jsonl', stages=Counter(c.get('stage','comparison') for c in cases),
                          scripts=Counter(c['kind'] for c in cases if c.get('stage')=='vm'), **summary)))


if __name__ == '__main__':
    audit()
