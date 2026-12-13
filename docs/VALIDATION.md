# SLH Wallet 0.1.2 · N2 and N3 validation

**Unsigned, local TN10 test candidate. New live payments are BLOCKED pending dedicated test funds.** The 2026-12-13 UTC worktree is based on `2f6c0ba9db6e8e14975b32ac98d4e9c9b98e4c94`. The [0.1.1 tests](VALIDATION-0.1.1.md) and [funded payment sequence](TN10-CANDIDATE.md) belong to the previous candidate. This report does not count them as new acceptance.

The V2 redeem script, digest, 400 CBU budget, address derivation, signature algorithm and single-input shape are unchanged. See [journal storage](N2.md), [previous outputs](N3-PREVOUT.md), [address synchronization](N3-SYNC.md) and [recovery instructions](../slh-wallet/web/docs/JOURNAL.md). Each result is scoped to the named environment and method. Evidence paths below are relative to `evidence/n23/` in the source workspace.

## Observations

| Scope | Status | Result and record |
| --- | --- | --- |
| Application tests | PASS | 75/75 in `browser/unit.tap`, including vault, frozen V2 vectors, amount handling, journal and input checks. The separate transport run passed 7/7 in `sync/transport.tap`. Related subsets overlap. |
| Desktop Chromium 156.0.8078.149 | PASS | 31/31 in `browser/desktop.json`. Local files, blocked network, simulated read RPC. Includes CSP, recovery, signing, lock and sandbox behavior. |
| IndexedDB and cross-tab behavior | PASS | `journal/chromium.json` covers real browser transactions, a terminated renderer, conflicting entries, lease and generation checks, archive reversal, 10,000 rows and 21-volume restore. RPC, quota failures, elapsed lease and chain observations were simulated. |
| Packaged UI and simulated submission | PASS | 17 scenarios in `browser/n23.json` with actual browser storage and a public witness. Imported 20 volumes, reopened 10,000 rows, then confirmed simultaneously in two tabs. Exactly one mock write, 10,001 records. Precommit quota failure produced zero writes. Crash, disconnect and post-submit storage failure reopened as `unknown`. Explicit rejection, exact replay, pending, unavailable index, chain removal, stale consent, fallback backup and Combined journal round trip were exercised. A restored journal used the funding parent instead of the supplied cursor. An imported acceptance was labeled unverified, excluded from the spendable estimate and linked to its TXID. Seven intended mock writes across all scenarios. No node received a transaction. |
| Previous output and signature | PASS | 14 tests in `prevout/node.tap`. Includes malformed and altered transactions, Full output eligibility, inconsistent evidence and incomplete replay scans. `prevout/tn10-current.tap` used a live TN10 node and simulated address limit for a historical signature. The live UTXO query found that input missing. Six changed chain views blocked observations before a later read succeeded. |
| Watch changes | PASS | `sync/tests.tap` covers simulated deltas, races, reconnects, invalidation and limits. `sync/chromium.json` exercises a real Blob Worker with a simulated removal and stop. `sync/tn10-final.json` shows a real subscription, initial snapshot and unsubscribe. Zero live deltas observed. |
| Populated rusty-kaspa v2.1.0 engine | PASS | `vm/current/tests.jsonl` records 144/144 expected outcomes. 90 reached TxScriptEngine, including 66 full V2 cases. `vm/bounds.jsonl` gives a conservative upper bound of 2,589,626 units within 4,009,999 available at 400 CBU. The existing pinned probe was reused. |
| Two new synthetic desktop exports | PASS | `browser/exports.jsonl` records independent Python, OpenSSL, noble and real TxScriptEngine checks. Two outputs used 1,587,325 units with compute/storage/transient mass 130606/43333/359504. One output used 1,637,453 units with mass 130183/10390/359292. |
| Moto X40, XT2301-5, Android 13, Chrome 158.0.8127.107, `content:` | PASS | `moto/native.json` includes a real encrypted download, closing the test tab, Android file selection, reopening, unlocking and background lock. `moto/sign.json` uses synthetic file transfer and intercepted downloads. `moto/modes.json` covers Combined isolation and simulated Hot RPC. 9 + 19 + 11 checks. |
| Moto journal, same `content:` URI | PASS | `moto/journal.json` records a real IndexedDB probe, 10,000 synthetic imports in 20 volumes, tab closure, reopen and 50-row pagination. CDP substituted a disposable database name, then the test deleted that database. No real submission. |
| Moto Chrome `file:` | BLOCKED | Android could not resolve the local `ACTION_VIEW` intent for the Chrome package. No Chrome file target opened. This observation applies to the tested launch method. |
| TN10 address and rate read | PASS | `tn10/read.json` records read-only requests from the current Hot page to vector, quark and electron v2.1.0, using a synthetic public address. |
| New TN10 receipt, payment, change spend and advanced submission | BLOCKED | No dedicated funding available. No new spend TXID, fee, mass or selected-chain Full acceptance is claimed. Both public faucet pages returned a verification challenge. No previous wallet or funding permission was reused. |
| Mobile live broadcast, iOS, Firefox, independent audit and mainnet | NOT_RUN | The Android device was connected to a debugger. The tests do not establish physical isolation. |
| Publisher signature | NOT_RUN | Owner deferred signing. Checksums alone cannot authenticate the publisher. |

## Address limits and UI response

`browser/stress.json` and `moto/stress.json` use synthetic ASCII WebSocket replies. The fixture is generated before timing. Values show elapsed time in ms, maximum animation frame gap in ms and peak sampled main-realm JS heap in decimal MB. Chrome on Android rounds the heap readings. These samples exclude Worker and process memory. Individual runs include message delivery and scheduling. They do not establish worst-case latency.

| Rows | Frame bytes | Desktop elapsed / gap / heap | Moto elapsed / gap / heap | Display |
| ---: | ---: | ---: | ---: | --- |
| 10,000 | 3,778,921 | 445.2 / 51.5 / 20.5 | 841.5 / 162.2 / 10.0 | 100 choices on the first page |
| 10,001 | 3,779,300 | 190.0 / 19.6 / 11.5 | 312.0 / 38.0 / 10.0 | Balance unavailable, no choices |
| 50,000 | 18,938,921 | 54.3 / 16.2 / 30.1 | 57.0 / 41.6 / 21.7 | Frame rejected |
| 100,000 | 37,888,921 | 44.2 / 16.2 / 48.7 | 55.6 / 40.4 / 50.4 | Frame rejected |

Keep the 10,000-entry and 8 MiB address bounds. Even a rejected frame reaches the browser and may consume substantial memory. Client paging cannot bound network transfer. Incremental updates are provisional. Standard confirmation independently reads the input again. Historical Full verification proves prior eligibility only. A separate advanced approval is required when the current UTXO state is unavailable. A known missing, mismatched or ineligible input blocks this path. A pruned history or changing chain may prevent review.

## Identifying the tested HTML

| File | SHA-256 |
| --- | --- |
| `slh-wallet-cold.html` | `9af9659358b1228c3fd8f5043cd395ae453ec996110191a257c5e0766d82506d` |
| `slh-wallet-hot.html` | `b4dd8fbf73e7046ad15cf73a090c452a547c4fdb5b32b0c2b92f5821f1f036ea` |
| `slh-wallet.html` | `41a0ca760352fc1efa4adfc15ac9c3b7d46d1e9c71fba8773cd0166516711179` |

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

[VM instructions](VM.md) cover the engine. The [N2/N3 VM record](../evidence/n23/vm/README.md) details this rerun. Read-only network probes are separate from these local scenarios. The wallet never retries a write in response to a failed test or observation.
