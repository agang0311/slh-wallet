# Changelog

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
