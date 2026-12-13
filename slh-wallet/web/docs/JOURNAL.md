# TN10 broadcast journal · Experimental unsigned 0.1.2 release

**If a payment is uncertain, keep the original signed file private and check its TXID.** Never sign a replacement or switch inputs to resolve uncertainty. Anyone with the signed file can submit it. Deleting a record cannot revoke a signature.

## Recover and back up

1. Check the storage message in Hot. On restart, use **Import volume** for each missing part of your latest trusted backup. Reconcile 0.1.1 attempts separately. There is no import or migration for the old format.
2. Select the record and choose **Check selected transaction**. Without the record, use **Check status** with your independently saved TXID. Wait if pending or uncertain. Compare with another trusted TN10 node if needed. A missing record cannot establish failure.
3. After attempts or status changes, choose **Export journal**, then **Save next volume** until **End of batch**. Verify every download. Each regular volume holds up to 500 records. Check the batch ID and every part number from 1 through `parts`. A journal write in another tab sharing the database interrupts the next export step. Discard the incomplete batch and restart. Importing a single volume does not establish that the batch is complete.
4. If considering a replay, reopen the original signed file, choose **Verify transaction** and compare recipient, payment, fee, change, outpoint and TXID with the offline review. Check the exact replay box and any separate advanced or session warnings. Confirm rebroadcast once. No lookup, import or mode switch submits a transaction.

## Storage and submission

- **Persistent journal.** Standalone Hot probes IndexedDB by writing, reading and deleting a test value. History is limited by available storage. Tabs sharing the database check outpoint, unique TXID and fingerprint in one read/write transaction. Versions, attempt tokens and a 45-second lease guard concurrent updates. The transaction must complete before submission.
- **Session only.** Combined always uses memory, as does standalone Hot if the probe fails. The limit is 1,500 distinct inputs. A reload, tab closure or crash erases the session journal. Each confirmation requires consent and requests a download of the whole session including the new `unknown` record before sending. **The browser may fail to save it.** Check the file yourself.
- **Storage boundaries.** Local `file:` and Android `content:` paths, browsers, profiles and devices may use different stores. Private browsing, eviction or clearing data can erase history. **Clear session** preserves the journal. Combined keeps it in the shell for Hot. Cold receives no journal, snapshot or UTXO cache from Hot.

After fresh payment checks, Hot records `unknown` before making at most one `submitTransaction` call with `allowOrphan: false`. A failed pre-submit write blocks the call. If storage is full or damaged, preserve unresolved records, export what you can and reconcile in a working persistent store. Nothing is automatically evicted by the wallet. If the outcome update fails, the pre-submit record may still say `unknown` even if the node received the transaction. Check the TXID before acting.

## Read the record

| State | Meaning |
| --- | --- |
| `unknown` | Attempt recorded. The call may never have started, or a timeout, disconnect or ambiguous reply may hide a submission. |
| `rejected` | This node explicitly rejected this attempt for this TXID. An earlier attempt may have succeeded. |
| `submitted` | The node returned the expected TXID. Acceptance remains unverified. |
| `pending` | The node reports a mempool or orphan pool entry. |
| `accepted` | A selected-chain Full record includes the TXID. Reorganizations can change acceptance. |
| `unconfirmed` | The node reported no pool entry and the completed scan from the local cursor or verified funding parent found no acceptance, with no earlier accepting hash. |
| `unavailable` | Status is inconclusive, for example an incomplete scan or a reported acceptance without a verified Full record. |

The latest attempt’s `outcome` stays separate from later `status` checks. A restored volume or mode handoff appears as **Imported · Unverified claim** until a local status check. The original attempt still carries its source label. Hot ignores an imported scan cursor. To review a replay, supply the funding transaction’s accepting block or let Hot look it up. Hot verifies the Full record and scans from its selected parent through a fixed sink, both at review and again on confirmation. A pruned or incomplete range blocks replay. Failed lookups preserve the last accepting hash. Imported observations and indexer hints cannot establish current acceptance.

Hot displays 50 records per page, active first. A fresh Full check can archive a transaction when its sole input spends the recorded outpoint, the sink’s blue score exceeds the accepting block’s by at least 100, and any previous accepting hash matches. A changed block, insufficient depth or failed recheck returns the record to active review. Archiving implies no finality and retains conflict protection.

## Replay and conflicts

Drafting in Hot blocks recorded inputs. For either signed format, Hot compares the outpoint, TXID and SHA-256 of the canonical rebuilt RPC JSON, including witness, budget and storage mass. A different signature can share the TXID. A fingerprint conflict blocks submission even for archived records.

Only a fresh `unconfirmed` result permits replay review. Hot repeats the status, input and signature checks after confirmation and compares the reviewed transaction again. Replay is blocked by prior acceptance, an incomplete search or an uncertain pool response. [Advanced verification](../README.md#verify-broadcast-and-track) still requires these checks. Other stores, missing backups and payments from different inputs remain outside this protection.

## Backup format and privacy

`slh-tn10-journal-<batch>-<part>.json` contains `format` (`slh-pay-v2-journal-2`), `network` (`testnet-10`), `batch`, `part`, `parts`, `count` and `records`. Each record contains `txid`, `outpoint`, `fingerprint`, `cursor` (pre-submit sink hash), `attemptedAt`, `outcome`, `updatedAt`, `status`, `accepting` and `archived`.

Hot accepts up to 1 MiB and 1,500 records per file. Each volume merges atomically. Invalid fields, duplicate keys, duplicate outpoints or TXIDs within a volume and conflicts block that volume. Matching local records win. Newly imported records start active and grant no replay permission.

The journal stores no signed payload, witness, wallet file or secrets. Backups are unauthenticated and can link payments across wallets. Keep them private. Import and export are local. Status checks can disclose TXIDs and cursors to nodes and TXIDs to a public indexer.
