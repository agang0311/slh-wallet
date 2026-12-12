# Security and support

SLH Wallet 0.1.0 is experimental software for Kaspa Testnet 10. **Never use mainnet funds, real wallet recovery words or a password reused elsewhere.** No independent audit, mobile compatibility certification or production security claim accompanies this release.

## Boundaries

- **Device and software integrity.** Obtain the local HTML from a trusted source. Check the digest against an independently trusted manifest. Hashes detect file changes but do not establish the publisher's identity. The release is unsigned. Malicious HTML, extensions, keyboards, browser bugs or a compromised device can expose secrets and authorize transactions.
- **Offline files.** The standalone signer has `connect-src 'none'` and embeds the required code. Use a physically disconnected machine. In the combined page the outer document hosts both modes and can hold the encrypted wallet in RAM. The hot child receives a separate public payload. Mode switching cannot isolate one operating system from itself.
- **Password protection.** An attacker with an encrypted wallet can guess passwords offline indefinitely. Use an unpredictable, unique password. Argon2id makes guesses expensive. Public metadata exposes the wallet identity. An attacker can replace a whole file or public descriptor. Compare the full address against an independent record.
- **Session exposure.** An unlocked worker can sign until it is destroyed or expires. A person or program controlling the unlocked page may authorize payments. The wrapping key and encrypted signing key coexist in that worker. Clearing mutable arrays is best effort. JavaScript strings, the clipboard, password managers, browser snapshots and operating-system storage may retain data.
- **Remote services.** Nodes see address lookups and submitted transactions. The optional REST history and acceptance locator see address or transaction IDs. Explorer links share the selected identifier with kaspa.stream. Remote data can be false, incomplete, censored or affected by a reorganization. Verify important observations independently.
- **Authorization.** Treat every signed file as spendable. Signing another transaction, locking or resetting the page cannot revoke it. The software has no persistent double-spend journal. It checks the V2 payment message and constrains transaction shape. Read [the precise binding](docs/PROTOCOL.md) before relying on it.
- **Scope of post-quantum claims.** SLH-DSA protects the spending condition of this specific script. Password entropy, hash commitments, implementation correctness, recipient scripts, device security and network consensus carry their own assumptions. Receiving funds at another type of address changes their protection.

## Reporting a problem

Use GitHub's private vulnerability reporting option on the repository if available. Otherwise open an issue asking for a private contact channel without disclosing sensitive details. For ordinary bugs, include the version, operating system, browser, page mode, exact error and steps using synthetic test data. Never attach an encrypted wallet, recovery words, passwords, personal watch files or an unbroadcast signed transaction.

If a file password may have leaked together with the file, assume the wallet is compromised. Stop using that key. Re-encrypting the same key cannot invalidate a stolen copy.
