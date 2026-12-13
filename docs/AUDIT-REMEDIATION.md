# SLH Wallet 0.1.1 audit response

**Unsigned TN10 candidate.** The source update is based on `ddcbd75a68aef9519fa0681788bb233b4ea3e520`. The [input manifest](../evidence/supply/reviewed/inputs.sha256) identifies the reviewed build. The [validation report](VALIDATION-0.1.1.md) lists commands, results and limits. Paths below are relative to the source repository. The offline ZIP includes the guides. Test code and raw evidence stay in the source workspace.

## H-01 · PASS for the V2 mitigation

`slh-wallet/binding.py` requires one input. A small output cannot borrow value for its next fee. `slh-wallet/web/policy.js` computes P2PK Max affordability from the production quote, exact integer storage mass and selected fee. `coin-list.js`, `app.js`, `online.js` and both page templates separate spendable input value, limited amounts and excluded coinbase or covenant entries. Both receive panels recommend at least 1 TKAS per deposit. `payment.js` checks every nonzero change output in the shared plan. It refuses unsafe change without changing the payment or fee. The worker independently rebuilds the reviewed payment.

`policy.test.mjs`, the desktop import tests and the six VM storage-boundary cases cover the [thresholds](PROTOCOL.md#spendability-and-fees-in-the-candidate). Small deposits can still arrive. A future consolidation or fee-sponsorship contract requires separate design, migration and audit. Existing V2 funds remain subject to the original script.

## H-02 · PASS for the pinned offline engine

The prior public signature checks omitted complete V2 transactions. `vm/` now executes populated P2SH spends and mutated authorizations in rusty-kaspa v2.1.0, with independent Python, OpenSSL, noble and JS checks. See [VM results and case definitions](VM.md), `evidence/vm/tests.jsonl`, `rerun.jsonl` and `browser-exports.jsonl`. Each full run passed 144 assertions. No unauthorized payment mutation in these cases passed its applicable checks. Wider witness pushes, budget changes and storage commitments have different enforcement points. Complete node validation, live UTXO availability and network acceptance remain separate.

## M-01 · PASS within documented limits

A 1,000-entry display limit previously blocked the whole address. In the pinned node source, `rpc/core/src/api/ops.rs`, `rpc/core/src/api/rpc.rs` and `rpc/service/src/service.rs` expose an address-vector query with no page token or direct outpoint argument. The covenant-ID method does not select a plain wallet outpoint. `network.js` validates the complete returned list, checks duplicates and extracts the specific input during verification and pre-submit review. `coin-list.js` pages through 100 eligible entries. `payment.js` supports the same bounded snapshot. `base/src/rpc.js`, `base/src/json.js` and `public-json.js` bound parsing. The address read permits at most 10,000 records, 8,388,608 frame characters and 160,000 parsed values. Offline snapshot files have an 8 MiB byte limit.

`policy.test.mjs` covers 999, 1,000, 1,001 and 10,000 entries, malformed responses, duplicates and overflows. Chromium reached page 11 and rechecked signed inputs. A node can omit records or fail before returning data. No completeness proof exists. Check an independent synced, indexed node if the result is suspect. For an address exceeding these limits, use separately reviewed tooling with a complete index. Never trim a response to bypass verification.

## M-02 · PASS

A fixed budget previously lacked a worst-case calculation. `vm/bound.py` accounts for the complete canonical path including all optional WOTS+ steps. The maximum of the two static bounds is 2,589,626 units. The declared 400 CBU provides 4,009,999 units. Two independent sets of 1,000 valid signatures passed, and an insufficient budget failed as expected. The [proof and distributions](VM.md) apply to the pinned meter, script and shapes. Recalculate on changes to any of them.

## M-03 · BLOCKED for publisher authentication

A replaceable same-site checksum cannot authenticate the publisher. `tools/release/` now supports detached GPG signatures and strict archive checks. The [supply review](../evidence/supply/README.md) covers downloaded v0.1.0 assets, the saved manifests, independent rebuild, archive members, tamper tests and a public GPG test signature. The publisher deferred signing for this source update. A real publisher signature remains unavailable. The key owner must authenticate the full fingerprint through an independent channel, sign offline and repeat the signed checks in [SIGNING.md](SIGNING.md). Never provide the agent with private keys. No release or tag was changed. Consider marking v0.1.0 a pre-release only after separate owner approval.

## M-04 · PASS for manual fee handling

The previous static fee controls offered no congestion signal. `policy.js` and `online.js` read the first normal bucket of `getFeeEstimate` on refresh. `rpc/core/src/model/feerate_estimate.rs` specifies sompi/gram. The UI displays uncertainty and an advisory estimate, with distinct messages for low relay fee, storage mass, cap, unavailable estimates and unsafe change. The 0.2 TKAS default and 0.25 TKAS hard wallet cap remain. No automatic increase, signature or retry occurs. Wait and refresh when fees exceed the cap. `policy.test.mjs` covers unavailable, low, normal, fractional and hostile rates. `evidence/local/tn10-read.json` records live read-only checks. A node can misquote rates or reject a transaction.

## M-05 · PASS in simulations

The earlier in-memory attempt map lost context on mode switches and could not distinguish exact replay from conflict. `journal.js`, `journal-format.js`, `online.js` and `shell.js` keep a public record across mode changes with optional import and export. They compare the complete reconstructed RPC fingerprint as well as the TXID and outpoint. Replay requires fresh status, input and signature checks twice plus explicit consent. Timeout remains unknown. Acceptance requires the node's selected-chain Full record. `journal.test.mjs` and `journal-ui.test.mjs` simulate timeouts, rejection, preflight failure, conflicts, status loss, import, restart, pending and reorganization. The [journal guide](../slh-wallet/web/docs/JOURNAL.md) covers privacy, record loss, cross-tab limitations and recovery. Separate inputs may still fund duplicate payments. The live run submitted each payment once. Replay and failure scenarios remained simulated.

## L-01 · PASS for build isolation

The fallback dependency tree bypassed the lock. `pack.mjs` now requires local locked packages and a local build binary. `template-slots.mjs` and the frozen public fixtures protect template byte identity. `tools/release/candidate.py` requires two identical clean builds. `tools/release/test_release.py` checks the missing, linked, wrong and fallback inputs. See [build instructions](BUILD.md) and `evidence/supply/`. The 2026-12-12 UTC npm advisory check reported zero findings. Package metadata was unchanged apart from the application version. Future advisories and compromise of the build host remain possible.

## L-02 · PASS

The baseline did not grant a project license. The owner delegated the choice. [LICENSE](../LICENSE) now provides the MIT terms under the repository author's public handle. The root README and web package metadata identify the license. The ZIP contains the full text and its checksum. Keep the notice with any separate distribution of the HTML. The embedded noble, qr and rusty-kaspa notices still govern their respective components. The staged pages are identical to the live-tested files.

## V-01 · PASS for the tested configurations

Vault, desktop, VM, Android Chrome 158 and the [live TN10 payment sequence](TN10-CANDIDATE.md) passed. On the Moto X40, Chrome passed the native file cycle and signing checks using local `content:` URLs. The older ZUI Chromium 97 browser on that phone still failed forced `content:` startup and native download. Use an updated browser. The phone used simulated RPC for the broadcast preflight. The real payments used desktop Chromium. See the [validation report](VALIDATION-0.1.1.md) for scope, evidence and reproduction. M-03 remains open.
