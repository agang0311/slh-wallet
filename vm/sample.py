"""M-02. Generate fresh signatures in RAM, then run each under its declared budget."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import sys
from datetime import datetime, timezone
from fixtures import NET, attach, binding, contract, draft, keypair, probe, sign, verify
from bound import bound
from slh205 import verify_counted


def log(**data):
    print(json.dumps(data, separators=(',', ':')), flush=True)


def stats(rows):
    values = sorted(rows)
    return {'min': values[0], **{f'p{p}': values[(len(rows)*p-1)//100] for p in (50,90,95,99)}, 'max': values[-1]}


def run(count, jobs):
    upper = [bound(n)['upperUnits'] for n in (1,2)]
    keys = [keypair() for _ in range(4)]
    scripts = [contract(pk) for _, pk in keys]
    log(startedUTC=datetime.now(timezone.utc).isoformat(), samples=count, workers=jobs, keys=len(keys))

    def make(n):
        k = (n//2)%4
        sk, pk = keys[k]
        tx = draft(scripts[k], n, n%2)
        message = binding.digest(NET, tx)
        sig = sign(sk, message)
        ok, counts = verify_counted(pk, sig, message)
        if not ok or not verify(pk, sig, message):
            raise ValueError(f'independent verification failed at {n}')
        return sig, counts['wots.f']

    with ThreadPoolExecutor(max_workers=jobs) as pool:
        signatures = []
        for n, row in enumerate(pool.map(make, range(count)), 1):
            signatures.append(row)
            if n%100 == 0:
                log(verifiedOpenSSLAndPython=n)
    unique = len({sha256(s).digest() for s, _ in signatures})
    if unique != count:
        raise RuntimeError('duplicate signature')
    units, budgets, failures = [], [], []
    for n, (sig, steps) in enumerate(signatures):
        k = (n//2)%4
        tx = draft(scripts[k], n, n%2)
        result = probe(attach(tx, scripts[k], sig))
        item, = result['inputs']
        ok = (result['ok'] and item['signatureScriptBytes'] == 89623 and item['usedSigOps'] == 0
              and item['committedUnits'] == 4009999 and item['withinSignatureScriptLimit']
              and item['usedUnits'] <= upper[n%2] and item['coveringBudget'] == item['usedUnits']//10000
              and result['mass']['withinBlockLimits'])
        log(n=n, keyIndex=k, outputs=1+n%2, wots=steps, units=item['usedUnits'], cbu=item['coveringBudget'],
            status='PASS' if ok else 'FAIL', error=item['error'])
        if ok:
            units.append(item['usedUnits'])
            budgets.append(item['coveringBudget'])
        else:
            failures.append(n)
    log(endedUTC=datetime.now(timezone.utc).isoformat(), uniqueSignatures=unique, passed=len(units),
        failures=failures, units=stats(units) if units else None, coveringCBU=stats(budgets) if budgets else None,
        status='FAIL' if failures else 'PASS')
    return int(bool(failures))


if __name__ == '__main__':
    sys.exit(run(1000, 5))
