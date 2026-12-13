# N2 / N3 evidence · 0.1.2

The [scope and measurements](../../docs/VALIDATION.md) cover an unsigned TN10 worktree based on `2f6c0ba9db6e8e14975b32ac98d4e9c9b98e4c94`. This folder contains public records. No live signature file, encrypted wallet, password or recovery material is required to reproduce the offline tests.

| Group | Status | Scope |
| --- | --- | --- |
| [Build](build/build-info.json) | PASS | Two separate installations, 75/75 tests per build, identical HTML, ZIP and manifest. [Seven release-tool tests](build/tools.log). [Consistency and one-bit negative controls](build/consistency.log). |
| [Browser](browser/n23.json) | PASS | Chromium with simulated network. Real storage, public witness, simultaneous tabs, advanced confirmation, session fallback and Combined. See also [desktop](browser/desktop.json), [IndexedDB](journal/chromium.json) and [stress](browser/stress.json). |
| [Android](moto/journal.json) | PASS | Moto X40, Chrome 158, `content:`. Real, temporary IndexedDB database and synthetic volumes. [Native encrypted file cycle](moto/native.json), [signature checks](moto/sign.json), [modes](moto/modes.json) and [stress](moto/stress.json). No live submission. |
| Android `file:` | BLOCKED | The ACTION_VIEW intent did not open a Chrome target. |
| [Final VM rerun](vm/current/tests.jsonl) | PASS | `inspect.js` and `policy.js` changed after the [initial regression runs](vm/README.md). The earlier input list therefore failed against the final tree. Repeated the full 144 cases and static bounds in a network namespace with the final [expanded inputs](vm/current/inputs.sha256). Verified input hashes before and after, and compared bounds byte for byte. Browser exports were checked [separately](browser/exports.jsonl). |
| [Current public TN10 reads](tn10/read.json) | PASS | No submissions. The [subscription](sync/tn10-final.json) returned no real delta. The [historic Full lookup](prevout/tn10-current.tap) combined live node reads with simulated capacity failure. Earlier failed probes are retained. |
| [Disposable identity](tn10/identity.json) | PASS | Created, saved, reopened and locked with the matching Cold candidate. [Hot read](tn10/disposable-read.json) saw zero UTXOs on all three nodes. The vault is temporary. Confirm that it is still available before any test funding. |
| New funding, normal spend and advanced change spend | BLOCKED | No newly authorized funding source was available. No transactions were sent, no new acceptance evidence exists. |
| Publisher signature | NOT_RUN | Deferred by owner. |

## Review follow-up

- [Hot integration](browser/n23.json) passed 17 scenarios with mock RPC. Pending evidence and missing inputs survived a node change. An observed removal during confirmation resulted in zero submissions. [UI handlers](prevout/ui-final.tap) cover the journal-free accepted case and a subsequent import.
- [Previous output tests](prevout/node.tap) cover a fixed sink and incomplete ranges. Restored attempts require a verified Full funding parent before replay review. Imported status is marked unverified. Local observations and the original claim have separate labels. In the browser test, a recorded input remained in the address total, contributed zero to the spendable estimate and linked to the correct TXID. Another tab can still change the journal after a balance read. Drafting and submitting check again.
- [Transport tests](sync/transport.tap) cover ambiguous replies. [Storage tests](journal/chromium.json) cover an interrupted export when the generation changes. The user must check that all downloaded part numbers belong to the same batch. [Synchronization tests](sync/tests.tap) include retry exhaustion. The UI displays the last cache update, including incremental changes. It does not maintain a second timestamp for a previous snapshot.
- This build supersedes the earlier local 0.1.2 candidate. Cold is byte-identical. The Hot and Combined hashes changed. No live broadcast was performed during the review.

`build/inputs.sha256` identifies the build inputs. ZIP SHA-256 is `f00e2e2ea092d83a5e66595a386386bd10acb6618da6defeead54acf9f555927`. The [outer manifest](build/SHA256SUMS.txt) hashes to `39a3331f9ecb83295c98c54f0fe41e1c3d98399df62b49c1483385beed7c00fe`. Compare hashes against a separately trusted copy. See [build instructions](../../docs/BUILD.md) to recreate the local candidate and [source-level storage tests](../../docs/N2.md) for the isolated IndexedDB checks.
