# TN10 broadcast journal (M-05)

## Recover an uncertain payment

1. Keep the original signed transaction private. Anyone with `signed.json` or `rpc-transaction.json` can attempt to spend the input. Record the TXID independently before submitting.
2. After a submission attempt, use **Export journal** to save `slh-tn10-journal.json`. Export again after a new attempt or status change. A crash before export can lose the latest attempt.
3. On restart, use **Import journal** with your latest trusted copy before opening a previous payment. Select the record and choose **Check selected transaction**. Without a journal, use **Check status** with your independent TXID. Compare against another trusted TN10 node if the result is unclear.
4. Wait if the transaction is pending, accepted or uncertain. A missing record cannot establish that a transaction failed. Never switch to another input or sign another transaction just to repeat a payment.
5. To retry a recorded transaction, reopen the original signed file, choose **Verify transaction** and compare the full recipient, payment, fee, change, input and TXID with the offline review. Check the explicit rebroadcast box and choose **Confirm rebroadcast** once. A failed check requires a new review. No timer, import, lookup or mode change sends a transaction.

The online page keeps one record per attempted input across wallet resets and combined mode switches. **Clear session** clears the wallet and the retained encrypted file while preserving these duplicate-payment checks. Close the tab to discard the session. The journal uses no browser storage and has no cross-tab synchronization. Reloading, losing a tab, or navigating away can discard the journal. A missing, outdated or altered file can defeat duplicate detection. A different input can fund a second payment to the same recipient.

## Interpret observations

| State | Meaning |
| --- | --- |
| Not submitted in this review | Preflight failed before the submit call. Earlier attempts remain relevant. |
| `unknown` | The call began. A timeout, disconnect, unexpected reply or ambiguous error may hide a successful submission. |
| `rejected` | The selected node explicitly rejected this attempt for this TXID. A previous attempt may have succeeded. |
| `submitted` | The node returned the expected TXID. Acceptance remains unverified. |
| `pending` | The node reports a mempool or orphan pool entry. |
| `accepted` | A live check found the TXID in the node's selected-chain Full accepted record. A later reorganization can change this observation. |
| `unconfirmed` | The node reported no pool entry and the lookup returned no verified acceptance. Discovery is bounded and can miss records. |
| `unavailable` | The status check failed or was inconclusive, including an acceptance hint without a verified Full record. |

The journal keeps the latest submission outcome separate from subsequent status checks. An earlier accepting hash survives a missing record or failed lookup. A changed block or loss of acceptance may reflect a reorganization, limited history or different node views. Only fresh trusted node records establish current observations. Imported statuses, indexer hints and recorded timestamps are untrusted. No observation guarantees finality.

## Replay and conflicts

Both signed formats must reconstruct the same canonical RPC transaction. The journal compares the outpoint, local TXID and SHA-256 of the rebuilt RPC `jsonText` bytes, including witness, compute budget and storage mass. Consensus TXIDs omit some of these fields. A changed ID or fingerprint for the same input blocks submission. The online draft editor also blocks reuse of a recorded input. A new signature cannot revoke an old authorization.

Recorded attempts require fresh status checks at verification and again after manual confirmation. Only an explicit `pending === false` without a Full hit passes the status gate. Both stages also query the exact input, rebuild the transaction and verify its signature. The last check compares the reviewed and rebuilt RPC bytes, TXID and payment digest. The wallet records `unknown` immediately before one submit call. Checks cannot prevent another sender or a chain change racing the call.

## File and privacy boundaries

The `slh-pay-v2-journal-1` JSON envelope contains `format`, `network` (`testnet-10`) and `records`. Each record contains `txid`, `outpoint` (`transactionId:index`), `fingerprint`, `cursor` (the sink hash before submission), `attemptedAt`, `outcome`, `updatedAt`, `status` and `accepting` (last recorded accepting block hash or null). Times use UTC ISO strings with milliseconds. A replay updates the input's record. The wallet retains no signed payload in this file.

Import accepts up to 1 MiB and 1,000 distinct inputs per journal. Duplicate keys, unknown fields, duplicate inputs or TXIDs within a file, malformed records, conflicts and over-capacity merges fail atomically. Matching local records take precedence. A full journal blocks new inputs until you export, reconcile and start a new session. No records are automatically evicted. Files have no authenticity protection. They can link activity across wallets and reveal times and attempted payments. Keep copies private.

Import and export are local. Explicit status and replay checks can disclose the TXID and cursor to a node and the TXID to the indexer. Input checks disclose the wallet address to the node. The combined shell validates and retains the journal separately while offline. Only the online frame receives it on return. The offline frame receives the existing watch, draft or snapshot and offline envelope. Signed authorizations still pass transiently from the signer to the online review when requested. Use separate devices for physical isolation.

## Reproduce the simulations

Run `node --test journal*.test.mjs` in `slh-wallet/web` with the locked dependencies installed. The tests use synthetic data, simulated RPC responses and in-memory page handlers with a simulated DOM and verifier. They cover failure before submission, timeout after receipt, explicit rejection, conflicting payments, changed witness, manual replay, stale checks, import bounds, mode isolation, pending transactions, changed acceptance and node outages. Real browser, signature, VM and TN10 validation require separate evidence.
