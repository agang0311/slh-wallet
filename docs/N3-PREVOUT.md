# TN10 previous outputs and replay checks

Hot can verify a V2 payment from either a fresh UTXO observation or a selected-chain Full record of the funding transaction. **A historical output may already be spent.** Neither the verifier nor the manual input selector makes an RPC write.

## Choosing one output

Enter the funding transaction ID and zero-based output index. The optional accepting hash identifies the selected-chain block that **accepted** the funding transaction. Its containing block may differ. An explicit hash skips REST and a wrong hash fails. If omitted, Hot may send the public funding TXID to the TN10 indexer to locate a candidate accepting hash. Missing, invalid or unavailable hints require a manual hash or a later retry. The indexer supplies no amounts, eligibility or chain evidence.

`selectPrevout(rpc, watch, {transactionId, index}, {signal, accepting})` in [`prevout.js`](../slh-wallet/web/prevout.js) always reads Full data and also checks the live address response when available. It accepts a canonical decimal uint32 index or the corresponding integer. The returned `coin` is suitable for the single-input `plan()` function. The result has no balance or list count. `advanced` indicates that the current UTXO could not be checked. A fresh review is required after offline signing, even for an input previously observed live.

The trusted source is a synced preset TN10 node. `acceptedAt` checks selected-chain membership, obtains the selected parent, requests `getVirtualChainFromBlockV2` at `Full` verbosity and recomputes the original transaction ID. The read must survive the connection and chain-removal checks. The selected output must exist, commit to the watch script and have a positive, bounded amount. The Full DTO must explicitly include `covenant`, since the shared transaction adapter otherwise maps omission to null. A binding, unknown eligibility, no inputs or the reserved coinbase subnetwork (`01` followed by 19 zero bytes) blocks selection. These checks follow rusty-kaspa v2.1.0 `consensus/core/src/tx.rs`, `consensus/core/src/subnets.rs` and `rpc/service/src/converter/consensus.rs`. The transaction ID binds the subnetwork, amount, script and V1 covenant data. A watch file, signed file, imported snapshot or REST response cannot supply authoritative eligibility.

## Review and confirmation

The caller uses `withNode(url, signal, action, write)` with a fresh session for each action. Server network ID, sync state, boolean index capability and DAG network must pass. An address read for a previous output has its own read-only connection to the same preset and repeats identity checks. A bulk frame limit may close this connection. The original action connection remains pinned and never retries a write. The sync cache is excluded.

`checkLivePrevout(rpc, watch, op, expected)` returns one of the following outcomes. `expected`, when supplied, contains the exact decimal string `amount` and `spk`. `validateCoins(entries, watch, target)` in [`coins.js`](../slh-wallet/web/coins.js) checks every decoded entry within the capacity bound, including siblings and excluded coins. Target filtering only affects returned rows. A missing `covenantId` is rejected. No partial balance is returned on failure.

| Live result | Action |
| --- | --- |
| `verified` | Use the exact eligible output from the fresh response. |
| `unavailable` | Require a new Full observation before advanced review. Only a local address-read `LIMIT`, explicit `hasUtxoIndex === false` or the exact v2.1.0 `NoUtxoIndex` RPC error for `getUtxosByAddresses` qualifies. |
| `missing` | Stop with `SPENT`. |
| `mismatch` | Stop with `UTXO`, including inconsistent or duplicate rows. |
| `ineligible` | Stop with `COIN` for coinbase or covenant-bound outputs. |
| Exception | Stop on other RPC failures, timeouts, cancellation, invalid DTOs, worker failure or uncertain network identity. |

`reviewSigned(rpc, raw, watch, {signal, accepting, restore})` returns `{p, rpc, coin, source, observedAt, accepting, anchor, advanced, reason}`. For a restored journal entry, `restore` requires a fresh Full funding record even if the input is live. The selected parent used to request that Full record becomes `anchor`. A live result must agree with the historical amount and SPK. Replay search starts at the verified parent, ignoring the file cursor. Confirmation repeats both reads and compares the parent. Without a trusted anchor, the restored record can supply hints for a status lookup but cannot authorize a replay. `source` is `live` or `full`, `observedAt` is an ISO observation time and `reason` is `null`, `LIMIT` or `NODE_UTXO_INDEX_REQUIRED`. The accepting hash belongs to the funding transaction. A live review without restoration uses `null` for that hash. Explicit negative evidence blocks review even when a historical locator is available.

[`verifySignedWithPrevout(raw, coin, watch)`](../slh-wallet/web/inspect.js) is a local verifier. The caller establishes provenance through the preceding reads. Both the signed and RPC exports must reproduce the exact canonical DTO. Hot derives the V2 public key from the redeem script, reconstructs the witness and payment, checks the TN10 watch, outpoint, amount, script, sequence, budget, mass, fee, recipient and change, computes the TXID and independently reconstructs the SLH-DSA signature. A bare RPC export requires the same node-sourced input. `inspect(raw, watch, coins)` remains available to legacy tests.

Display **Signature verified locally; current UTXO availability not verified** and require separate consent for advanced review. Recheck the same evidence, exact rebuilt RPC, digest and TXID after confirmation. A mode or evidence change requires a new review. The [journal](N2.md) checks the fingerprint, conflict indexes and durable precommit. The UI must call synchronous `rpc.guardChain()` before approving and in the pre-submit guard, including after the journal transaction. It checks cancellation and the original connection. For `acceptedAt` Full reads, the chain-removal watch is scoped to the verified accepting block and its selected parent so unrelated 1-block tip churn on 10 BPS TN10 does not cause spurious failures, while any removal of a watched block, any malformed `VirtualChainChanged` notification or any response-level removal immediately invalidates the action. Unscoped chain reads (such as `replaySearch`) remain strict and fail on any subsequent `removedChainBlockHashes`. Later successful reads cannot clear a prior invalidation. The RPC wrapper checks again immediately before submission. Unobserved changes and races after a check remain possible. The node applies its own consensus and pool checks. A returned TXID still requires a subsequent acceptance check.

## Replay observations

`status(rpc, id, cursor, signal, previousAccepting)` rechecks any previous accepting hash first. A Full match returns `hit`. Otherwise it checks both transaction and orphan pools, then searches for the TXID from the journal cursor. Within **one** `withChainRead` the search first captures `getSink`, verifies that the cursor is a chain block and checks the blue score range. It validates one ordered ID list per added block. It stops after the page containing the captured sink, even if new blocks keep arriving. A cursor equal to the captured sink already covers the empty range. An earlier empty page, repeated hash, removal, invalid ID, missing row, score distance above 400,000, or failure to reach the sink in three pages of up to 20,000 blocks leaves the scan inconclusive.

A candidate from the node or REST requires Full verification. A pool hit blocks replay. `pending:false` requires a complete covered range, the exact node error for the requested TXID missing from the pools and no unresolved prior acceptance. Missing cursors, outages and partial observations cannot grant replay. REST is optional and never proves absence. The scan covers the recorded interval on one trusted node. It cannot prove global absence, detect every earlier attempt or revoke a signature. The journal requires fresh observations at review and send time, plus user consent. There is no automatic repayment or replay.

## Reproduction and evidence

Run from `slh-wallet/web` with Node 22.23.2, installed test dependencies and Python 3. The default tests reconstruct the public template and reuse the existing `evidence/followup` transactions. They generate no keys or new signatures.

```sh
node --test prevout.test.mjs
node --test --test-skip-pattern='noble signature and both exports' policy.test.mjs coin-sync.test.mjs ../../base/src/rpc.test.mjs
node --test journal-ui.test.mjs
N3_TN10_READ=1 node --test --test-name-pattern='TN10 read-only' prevout.test.mjs
```

The last command is opt-in. It reads an already-spent public funding output from the first preset node. A separate case injects only the address capacity failure while performing actual Full reads and local verification of the recorded signature. Only the test probe repeats observations when the node reports a changed chain view. Production review fails closed. Old transactions may become unavailable on pruned nodes.

| Scope | Result | Evidence |
| --- | --- | --- |
| Node fixtures, mocked RPC and socket | PASS | [14 tests](../evidence/n23/prevout/node.tap) |
| Policy, worker and RPC regression subset | PASS | [37 tests](../evidence/n23/prevout/regression.tap) |
| Simulated UI and journal | PASS | [11 tests](../evidence/n23/prevout/ui-final.tap) after an [earlier shell mock failure](../evidence/n23/prevout/ui-sim.tap) |
| Initial real TN10 observation | BLOCKED | [Initial run](../evidence/n23/prevout/first-run.tap) and [three-node diagnostic](../evidence/n23/prevout/full-read.json) encountered changes during chain reads. |
| Real TN10 read-only observation with simulated capacity failure | PASS | [Repeat](../evidence/n23/prevout/tn10.tap) and [final run](../evidence/n23/prevout/tn10-final.tap) verified the public funding output and historical signature. The live address result was `missing`. |
| New wallet, signing, real submission, browser, Android and VM execution | NOT_RUN | Outside this read-only verification scope. |
