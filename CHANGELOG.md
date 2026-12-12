# Changelog

## 0.1.1 · Unpublished TN10 candidate

- Keep V2 bytecode, derivation, payment encoding, 400 CBU, addresses and vault format unchanged. Existing V2 backups require no migration.
- Show input availability separately from the total. Reject change that cannot fund a modeled Max payment at the same fee. Show 100 eligible entries at a time with a 10,000-entry address limit.
- Display advisory normal node rates while retaining manual fees and the 0.25 TKAS wallet cap. Add an optional public broadcast journal, conflict protection and explicit replay review.
- Use explicit copies of flat payment fields and support cancellation on browsers lacking `AbortSignal.throwIfAborted`. Keep the local file restrictions and Worker self-check.
- Require locked local dependencies and reproducible builds. Add offline VM tests, browser checks, release verification and GPG instructions.
- [Candidate TN10 acceptance](docs/TN10-CANDIDATE.md) passed for receipt, a payment with change and a Max payment from that change.
- Add the [MIT License](LICENSE) for SLH Wallet and retain the third-party notices.
- On a Moto X40 with Android 13, Chrome 158 passed `content:` startup, native vault download and reopen, signing, locking, mode switching and simulated preflight. The older ZUI browser failed native download on the same phone.
- This TN10 source candidate is unsigned. The publisher's identity remains unverified. See the [validation report](docs/VALIDATION.md) and [audit response](docs/AUDIT-REMEDIATION.md).

## 0.1.0 — Experimental TN10 release

- English standalone offline, online and combined HTML pages.
- Encrypted wallet files with Argon2id and XChaCha20-Poly1305. A wallet password unlocks the signing worker. The 24 words and optional BIP39 passphrase are used for setup and recovery.
- Configurable idle lock from 1 to 60 minutes, default 5. Manual lock, backgrounding and mode changes end access to the signer.
- Multiple draft selection with separate review and approval for each transaction. One input per payment, optional V2 change and Max for the selected input.
- Public watch files, balance and history lookups, signed-transaction verification, explicit broadcast and selected-chain acceptance checks.

### Migration

Restore existing SLH V2 test backups once to create an encrypted wallet file. The password has no effect on address derivation. V1 used a different locking script and is unsupported.

### Validation status

Release packaging is separate from testing. New vault tests, browser interaction, mobile devices, V2 VM replay and end-to-end acceptance for this release are **NOT_RUN**. No independent security audit. The [two documented V2 observations](docs/TN10.md) concern historical payments and cannot identify the software that created them.
