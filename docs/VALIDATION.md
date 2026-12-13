# SLH Wallet 0.1.2 · N2 and N3 validation

**Experimental unsigned TN10 release.** The 2026-12-13 UTC release is based on `2f6c0ba9db6e8e14975b32ac98d4e9c9b98e4c94` (v0.1.1). The [0.1.1 validation](VALIDATION-0.1.1.md) and [0.1.1 TN10 payments](TN10-CANDIDATE.md) are historical records for the previous release. See [0.1.2 live TN10 acceptance](TN10-0.1.2.md) for the new on-chain sequence.

The V2 redeem script, digest, 400 CBU budget, address derivation, signature algorithm and single-input shape are unchanged. See [journal storage](N2.md), [previous outputs](N3-PREVOUT.md), [address synchronization](N3-SYNC.md) and [recovery instructions](../slh-wallet/web/docs/JOURNAL.md). Each result is scoped to the named environment and method. Evidence paths below are relative to `evidence/n23/` in the source workspace.

## Observations

| Scope | Status | Result and record |
| --- | --- | --- |
| Application tests | PASS | 75/75 in `browser/unit.tap`, including vault, frozen V2 vectors, amount handling, journal, scoped chain guards and input checks. Separate transport run passed 8/8 in `sync/transport.tap`. Related subsets overlap. |
| Desktop Chromium 156.0.8078.149 | PASS | 31/31 in `browser/desktop.json`. Local files, blocked network, simulated read RPC. Includes CSP, recovery, signing, lock and sandbox behavior. |
| IndexedDB and cross-tab behavior | PASS | `journal/chromium.json` covers real browser transactions, a terminated renderer, conflicting entries, lease and generation checks, archive reversal, 10,000 rows and 21-volume restore. RPC, quota failures, elapsed lease and chain observations were simulated. |
| Packaged UI and simulated submission | PASS | 17 scenarios in `browser/n23.json` with actual browser storage and a public witness. Imported 20 volumes, reopened 10,000 rows, then confirmed simultaneously in two tabs. Exactly one mock write, 10,001 records. Precommit quota failure produced zero writes. Crash, disconnect and post-submit storage failure reopened as `unknown`. Explicit rejection, exact replay, pending, unavailable index, chain removal, stale consent, fallback backup, Combined journal round trip, restored funding-parent anchor and locked-input exclusion were exercised. Seven intended mock writes across all scenarios. No node received a transaction. |
| Previous output and signature | PASS | 14 tests in `prevout/node.tap`. Includes malformed and altered transactions, Full output eligibility, scoped vs. unscoped chain-removal guards, inconsistent evidence and incomplete replay scans. `prevout/tn10-current.tap` used a live TN10 node and simulated address limit for a historical signature on the first observation with zero retries. |
| Watch changes | PASS | `sync/tests.tap` covers simulated deltas, races, reconnects, invalidation and limits. `sync/chromium.json` exercises a real Blob Worker with a simulated removal and stop. `sync/tn10-final.json` shows a real subscription, initial snapshot and unsubscribe. Live delta notifications (`removed` + `added`, balance `1` → `0.5`) were observed during Spend 1 in `tn10/spend-1-submitted.json`. |
| Populated rusty-kaspa v2.1.0 engine | PASS | `vm/current/tests.jsonl` records 144/144 expected outcomes on the final source tree. 90 reached `TxScriptEngine`, including 66 full V2 cases. `vm/bounds.jsonl` gives a conservative upper bound of 2,589,626 units within 4,009,999 available at 400 CBU. The existing pinned probe was reused. |
| Two new synthetic desktop exports | PASS | `browser/exports.jsonl` records independent Python, OpenSSL, noble and real `TxScriptEngine` checks. Two outputs used 1,657,207 units with compute/storage/transient mass 130606/43333/359504. One output used 1,701,069 units with mass 130183/10390/359292. |
| Moto X40, XT2301-5, Android 13, Chrome 158.0.8127.107, `content:` | PASS | `moto/native.json` includes a real encrypted download, closing the test tab, Android file selection, reopening, unlocking and background lock. `moto/sign.json` uses synthetic file transfer and intercepted downloads. `moto/modes.json` covers Combined isolation and simulated Hot RPC. 9 + 19 + 11 checks on the final HTML hashes. |
| Moto journal, same `content:` URI | PASS | `moto/journal.json` records a real IndexedDB probe, 10,000 synthetic imports in 20 volumes (8,821.6 ms), tab closure, reopen and 50-row pagination. CDP substituted a disposable database name, then deleted that database. No real submission. |
| Moto Chrome `file:` | BLOCKED | Android could not resolve the local `ACTION_VIEW` intent for the Chrome package. No Chrome file target opened. This observation applies to the tested launch method. |
| TN10 address and rate read | PASS | `tn10/read.json` and `tn10/disposable-read.json` record read-only requests from the final Hot page to vector, quark and electron v2.1.0. |
| Live TN10 receipt, standard spend, change spend via Advanced broadcast, IndexedDB archiving & 3-node replay | PASS | See [TN10-0.1.2.md](TN10-0.1.2.md). Disposable wallet received 1 TKAS (`dbc0a983...ef991`), made a standard 0.30 TKAS payment with 0.50 TKAS change (`63791979...f045`, 0.20 TKAS fee, 1,669,908 VM units) while a separate read-only `Watch changes` tab observed the live UTXO delta, then spent that 0.50 TKAS change using manual Full selection and Advanced broadcast with simulated 10,001-row address `LIMIT` (`f7f57b88...4b0a`, Max 0.30 TKAS, 0.20 TKAS fee, 1,662,873 VM units). Cold HTML (`9af96593...`) was identical throughout; Hot was updated before Spend 2 to scope `acceptedAt` chain-removal watches against 10-BPS tip churn (`0456d4c6...`). All 3 endpoints agreed on Full acceptance with 0 remaining UTXOs (`tn10/repeat.json`), Hot UI archived both in IndexedDB (`tn10/journal-archived.json`), and offline replay passed 6/6 (`tn10/replay.jsonl`). |
| Mobile live broadcast, iOS, Firefox, independent audit and mainnet | NOT_RUN | The Android device was connected to a debugger. Tests do not establish physical isolation. |
| Publisher signature | NOT_RUN | Owner deferred signing. Checksums alone cannot authenticate the publisher. |

## Address limits and UI response

`browser/stress.json` and `moto/stress.json` use synthetic ASCII WebSocket replies. The fixture is generated before timing. Values show elapsed time in ms, maximum animation frame gap in ms and peak sampled main-realm JS heap in decimal MB. Chrome on Android rounds the heap readings. These samples exclude Worker and process memory. Individual runs include message delivery and scheduling. They do not establish worst-case latency.

| Rows | Frame bytes | Desktop elapsed / gap / heap | Moto elapsed / gap / heap | Display |
| ---: | ---: | ---: | ---: | --- |
| 10,000 | 3,778,921 | 596.1 / 99.5 / 14.1 | 789.1 / 111.3 / 10.0 | 100 choices on the first page |
| 10,001 | 3,779,300 | 175.3 / 19.1 / 13.4 | 291.7 / 33.5 / 10.0 | Balance unavailable, no choices |
| 50,000 | 18,938,921 | 42.2 / 16.6 / 34.2 | 53.7 / 40.3 / 21.7 | Frame rejected |
| 100,000 | 37,888,921 | 41.2 / 18.1 / 49.3 | 56.6 / 39.6 / 50.4 | Frame rejected |

Keep the 10,000-entry and 8 MiB address bounds. Even a rejected frame reaches the browser and may consume substantial memory. Client paging cannot bound network transfer. Incremental updates are provisional. Standard confirmation independently reads the input again. Historical Full verification proves prior eligibility only. A separate advanced approval is required when the current UTXO state is unavailable. A known missing, mismatched or ineligible input blocks this path. A pruned history or changing chain may prevent review.

## Identifying the tested HTML

| File | SHA-256 |
| --- | --- |
| `slh-wallet-cold.html` | `9af9659358b1228c3fd8f5043cd395ae453ec996110191a257c5e0766d82506d` |
| `slh-wallet-hot.html` | `0456d4c6d5a9166c51f196e49554ecd04bad00996054fb8ae492b57747bb87a2` |
| `slh-wallet.html` | `3893860a23af8ae70af215d96dd8c5f07d5edb9340888bac0ac94c8d3b98164e` |

Follow [BUILD.md](BUILD.md) for two independent builds and the outer manifest. The ZIP includes this report. Its checksum, build results and verified input list are recorded externally under `evidence/n23/build/`. Use the current source tree to reproduce the offline tests. The browser scripts expect a trusted Playwright 1.63.0 installation and Chromium. Set `SLH_PLAYWRIGHT` to that package directory if needed.

```sh
DIST=evidence/supply/candidate-v012/dist
npm test --prefix slh-wallet/web
node --test base/src/rpc.test.mjs
node tools/browser/journal-db.mjs
node tools/browser/n23.mjs "$DIST"
node tools/browser/stress.mjs "$DIST"
node tools/browser/desktop.mjs "$DIST"
python3 -B tools/release/test_release.py
python3 -B tools/check_n23.py evidence/supply/candidate-v012
```

[VM instructions](VM.md) cover the engine. The [N2/N3 VM record](../evidence/n23/vm/README.md) details the regression runs. Read-only network probes are separate from these local scenarios. The wallet never retries a write in response to a failed test or observation.
