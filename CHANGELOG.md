# Changelog

## 0.1.2 · Experimental unsigned TN10 release

- Keep V2 scripts, payment digest, 400 CBU budget, key derivation and vault format unchanged.
- Record `unknown` before submission. Standalone Hot probes IndexedDB and checks conflicts atomically across tabs sharing the database. Combined and fallback sessions require consent and request a backup before sending.
- Replace the 1,000-input journal limit with paged history, reversible archiving and [JSON volumes](slh-wallet/web/docs/JOURNAL.md). Session storage remains bounded. There is no migration from the 0.1.1 journal.
- Add read-only **Watch changes** with worker validation and periodic address snapshots. The cache is provisional. Hot passes no snapshot to Cold.
- Separate local signature verification from live input checks. Add single-output lookup and explicit advanced broadcast using TN10 Full history when the address scan exceeds capacity or the UTXO index is unavailable.
- Scope `acceptedAt` chain-removal watches to the verified accepting block and its selected parent so 10-BPS tip churn does not spuriously abort historical Full checks, while keeping watched-block removals, malformed notifications and unscoped replay scans fail-closed.
- Live [0.1.2 TN10 acceptance](docs/TN10-0.1.2.md) passed for receipt, standard payment with change, live `Watch changes` UTXO delta observation, change re-spend via manual Full lookup and Advanced broadcast (with simulated 10,001-row address `LIMIT`), IndexedDB UI archiving, three-node Full recheck and offline VM/Python/OpenSSL replay.

See the [validation report](docs/VALIDATION.md) for version-specific evidence.

## 0.1.1 · Historical unsigned TN10 release

- Keep V2 bytecode, derivation, payment encoding, 400 CBU, addresses and vault format unchanged. Existing V2 backups require no migration.
- Show input availability separately from the total. Reject change that cannot fund a modeled Max payment at the same fee. Show 100 eligible entries at a time with a 10,000-entry address limit.
- Display advisory normal node rates while retaining manual fees and the 0.25 TKAS wallet cap. Add an optional public broadcast journal, conflict protection and explicit replay review.
- Use explicit copies of flat payment fields and support cancellation on browsers lacking `AbortSignal.throwIfAborted`. Keep the local file restrictions and Worker self-check.
- Require locked local dependencies and reproducible builds. Add offline VM tests, browser checks, release verification and GPG instructions.
- Add the [MIT License](LICENSE) for SLH Wallet and retain the third-party notices.
- The [TN10 report](docs/TN10-CANDIDATE.md) and [audit response](docs/AUDIT-REMEDIATION.md) document the historical 0.1.1 work only, including its device-specific observations.

## 0.1.0 — Experimental TN10 release

- English standalone offline, online and combined HTML pages.
- Encrypted wallet files with Argon2id and XChaCha20-Poly1305. A wallet password unlocks the signing worker. The 24 words and optional BIP39 passphrase are used for setup and recovery.
- Configurable idle lock from 1 to 60 minutes, default 5. Manual lock, backgrounding and mode changes end access to the signer.
- Multiple draft selection with separate review and approval for each transaction. One input per payment, optional V2 change and Max for the selected input.
- Public watch files, balance and history lookups, signed-transaction verification, explicit broadcast and selected-chain acceptance checks.

### Migration

Restore existing SLH V2 test backups once to create an encrypted wallet file. The password has no effect on address derivation. V1 used a different locking script and is unsupported.

The [two earlier V2 observations](docs/TN10.md) concern historical payments and cannot identify the software that created them.
