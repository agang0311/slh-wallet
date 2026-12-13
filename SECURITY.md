# Security and support

SLH Wallet 0.1.2 is a local, unsigned Kaspa Testnet 10 release. **Never use mainnet funds, real wallet recovery words or a password reused elsewhere.** There is no independent security audit. Check the version in the [validation report](docs/VALIDATION.md) and [0.1.2 TN10 acceptance](docs/TN10-0.1.2.md). The [0.1.1 evidence](docs/TN10-CANDIDATE.md) is historical.

## Protect the signer

- **Software and device.** Check the HTML against an independently trusted manifest. Hashes alone cannot authenticate the publisher. Malicious pages, extensions, keyboards or device software can capture secrets. Check downloads, reopening and recovery on your own device before receiving test funds.
- **Isolation.** Use standalone Cold on a physically disconnected machine. Cold sets `connect-src 'none'`. Combined shares a browser and operating system. Its shell can retain the encrypted wallet in RAM while Hot runs in an opaque-origin sandbox. Hot receives no vault or unlock material. Switching back passes the public watch and optional draft from Hot. The shell keeps the journal separate from Cold. No UTXO snapshot or cache crosses to Cold.
- **Wallet and session.** A stolen encrypted file permits offline password guessing. Use a strong unique password and compare the full address with an independent record. Anyone controlling an unlocked signer can authorize payments. Lock promptly. JavaScript strings, clipboard data, browser snapshots and OS storage may retain secrets.
- **Scope.** SLH-DSA protects the spending condition of this [V2 script](docs/PROTOCOL.md). Passwords, hash commitments, recipient scripts, implementation security and consensus have separate assumptions. V2 spends one input. Small deposits can become unusable under fee or storage policy.

## Verify each payment

- **Input evidence.** Offline drafts and snapshots are untrusted. Hot checks the synced TN10 node and independently rebuilds the transaction and verifies the witness and signature. Live checks bypass the provisional subscription cache. The wallet does not run a consensus VM.
- **Advanced broadcast.** Only an address scan capacity limit or unavailable UTXO index allows this path. A trusted node’s selected-chain Full record must establish the original output, amount, script and eligibility. Coinbase, covenant-bound or unclear inputs are blocked. Missing or mismatched live results, network errors and failed verification cannot be overridden. **The output may already be spent.** Separate consent is required.
- **Authorization.** Treat signed files as spendable. Locking, deleting a journal or signing again cannot revoke them. A node reply, rejection or missing record cannot settle whether an earlier payment succeeded. The node checks the actual input and consensus rules on submission. Recheck selected-chain acceptance after a possible reorganization. Never switch inputs to resolve uncertainty.
- **Local history.** Hot journals `unknown` before submission. Conflict checks cover active and archived entries in the same store. IndexedDB can be cleared or evicted. Session-only records can disappear on reload or crash. Backup downloads can fail. Keep all [journal volumes](slh-wallet/web/docs/JOURNAL.md) private and reconcile missing history before paying. Different stores, altered backups or another input can allow duplicate payments.
- **Privacy and trust.** Nodes see address queries, subscriptions and submissions. REST history and block lookups may disclose addresses or TXIDs to the indexer. Explorer links share identifiers with kaspa.stream. Remote data can be incomplete or false. Check important observations with independent trusted nodes.

## Reporting a problem

Use GitHub’s private vulnerability reporting option if available. Otherwise request a private contact channel in an issue without disclosing sensitive details. For ordinary bugs, include the version, OS, browser, page and storage mode, error and steps using synthetic data. Never attach wallet files, words, passwords, personal watch files, journals or signed transactions.

If the file and password may have leaked together, stop using that key. Re-encrypting it cannot invalidate a stolen copy.
