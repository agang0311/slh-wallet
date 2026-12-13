# SLH Wallet 0.1.2 · Experimental TN10 release

A local, single-file wallet for experimenting with **SLH-DSA-SHA2-128s on Kaspa Testnet 10**. It uses one fixed P2SH address and a stateless hash-based signature for each payment. The redeem script checks the signature and the transaction fields using existing Kaspa Script operations.

> **Testnet only.** Use a disposable test backup. Never enter recovery words from a wallet holding real assets. This release is unsigned and has no independent security audit. Check the version and scope in the [validation report](docs/VALIDATION.md) and [0.1.2 TN10 acceptance](docs/TN10-0.1.2.md). All 0.1.1 evidence is historical.

[User guide](slh-wallet/web/README.md) · [Broadcast journal](slh-wallet/web/docs/JOURNAL.md) · [Security](SECURITY.md) · [Build instructions](docs/BUILD.md)

## Release files

| File | Use it for |
| --- | --- |
| `slh-wallet-cold.html` | Create, restore, unlock and sign on a disconnected device. |
| `slh-wallet-hot.html` | Check public balances, prepare payments, verify signatures, broadcast and track acceptance. |
| `slh-wallet.html` | Switch between both modes on one device. This shares the computer and browser. |
| `slh-wallet-tn10.zip` | All three pages, checksums and offline documentation. Extract before use. |

The HTML files need no server, npm installation or browser extension. Check the files against an independently trusted `SHA256SUMS.txt` before opening them. Checksums alone cannot authenticate the publisher. See [GPG instructions](docs/SIGNING.md).

## First payment

1. On the disconnected device, open the cold file and select **Create wallet**. Write down the 24 words in order, confirm them, set a strong wallet password and choose **Save wallet file**. Back up any optional BIP39 passphrase separately.
2. Reopen the encrypted file with the password and compare the complete address. Export **watch.json**. Transfer only this public descriptor to the online device. Receive test funds at the verified V2 address.
3. In Hot, check the journal storage mode and import any missing backup volumes. Open `watch.json` and select **Refresh balance**. Choose one UTXO, enter another `kaspatest:` address and amount, review and save `unsigned.json`.
4. Offline, open the encrypted file and unlock with the password. Choose **Open drafts**, compare the recipient, amount, fee, change and input, then sign. Save the wRPC transaction. You can review and sign further drafts until the wallet locks.
5. In Hot, open `rpc-transaction.json`, choose **Verify transaction**, compare the details and record the transaction ID (TXID). Confirm once. Check any requested backup download, export all [journal](slh-wallet/web/docs/JOURNAL.md) volumes and use **Check status** for selected-chain acceptance. Keep the signed file private. If uncertain, wait and check the TXID before taking further action.

## Storage and input checks

- Standalone Hot probes IndexedDB. **Session only** applies if the probe fails and always in Combined. A crash or reload can erase session records. Hot records `unknown` before submission and requests a backup download in session mode. Verify the file yourself.
- **Watch changes** shows a provisional balance. The node still returns the whole address list. Hot limits it to 10,000 entries and 8 MiB. Live payment checks run independently of the cache.
- If the scan exceeds capacity or the UTXO index is unavailable, Hot can [look up one historical output](slh-wallet/web/README.md#look-up-one-historical-output) or review a signed file directly. Advanced broadcast requires a synced TN10 node’s selected-chain Full record and separate consent. **The input may already be spent.** A missing, mismatched or ineligible live input blocks submission.

## What the wallet supports

- One native v1 input, one payment and optional change back to the same script. **Max** spends the selected UTXO less the fee. V2 cannot merge inputs or add a fee payer. Request at least 1 TKAS per deposit where practical. For candidate acceptance, limit each test transaction to 1 TKAS.
- Default fee of 0.2 TKAS, maximum 0.25 TKAS and a fixed 400 CBU budget. The wallet separates model-spendable, policy-limited and excluded inputs and blocks change that fails its single-output test. Node fee estimates are advisory. Wait during congestion if the quote exceeds the cap.
- Up to 20 distinct drafts per offline selection. Each requires its own approval. Auto-lock defaults to five idle minutes and can be set from one to sixty minutes. Switching modes or hiding the signing page locks it.
- V2 key derivation and the encrypted wallet format are unchanged. V1 outputs remain unsupported. Hot cannot import 0.1.1 journals. Reconcile earlier attempts independently before paying.

The [0.1.1 audit response](docs/AUDIT-REMEDIATION.md), [0.1.1 TN10 evidence](docs/TN10-CANDIDATE.md) and [earlier V2 observations](docs/TN10.md) are historical records only.

## Project map

| Path | What to read |
| --- | --- |
| [User guide](slh-wallet/web/README.md) | Backups, recovery, daily use, file transfer and troubleshooting |
| [Security model](SECURITY.md) | Trust boundaries, limitations and safe reporting |
| [Wallet format](docs/VAULT.md) | Key derivation, password encryption and session lifecycle |
| [Transaction design](docs/PROTOCOL.md) | V2 binding, verification, fee model and authorization boundaries |
| [Build and review](docs/BUILD.md) | Local packaging, test commands and a manual review plan |
| [Changelog](CHANGELOG.md) | Candidate changes and version history |
| [Script generator](slh-wallet/scriptgen.py) and [binding](slh-wallet/binding.py) | Kaspa Script bytecode and the payment message |
| [Browser source](slh-wallet/web/) and [Kaspa helpers](base/src/) | Offline worker, online client, page packer and network primitives |

The source repository includes an [offline test harness](docs/VM.md). The HTML wallet does not run a node or a consensus VM.

## License

SLH Wallet is available under the [MIT License](LICENSE). Keep the copyright and permission notice with copies or substantial portions, including redistributed HTML pages. The ZIP includes `LICENSE` for that purpose. Each HTML page retains the bundled libraries' own notices. See [third-party references](docs/BUILD.md#dependencies-and-attribution).
