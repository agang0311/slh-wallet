# SLH Wallet 0.1.1 · TN10 candidate

A local, single-file wallet for experimenting with **SLH-DSA-SHA2-128s on Kaspa Testnet 10**. It uses one fixed P2SH address and a stateless hash-based signature for each payment. The redeem script checks the signature and the transaction fields using existing Kaspa Script operations.

> **Testnet only.** Use a disposable test backup. Never enter recovery words from a wallet holding real assets. No independent security audit. This TN10 candidate is unsigned. [Build the three local HTML files](docs/BUILD.md) from the reviewed source and compare the [recorded hashes](docs/VALIDATION.md#files-and-reproducibility). Two live candidate payments have [selected-chain Full evidence](docs/TN10-CANDIDATE.md). Mobile testing is limited to the device and opening paths in [validation](docs/VALIDATION.md).

[Audit response](docs/AUDIT-REMEDIATION.md) · [User guide](slh-wallet/web/README.md) · [Security](SECURITY.md) · [Build instructions](docs/BUILD.md) · [TN10 observations](docs/TN10.md)

## Local candidate files

| File | Use it for |
| --- | --- |
| `slh-wallet-cold.html` | Create, restore, unlock and sign on a disconnected device. |
| `slh-wallet-hot.html` | Check public balances, prepare payments, verify signatures, broadcast and track acceptance. |
| `slh-wallet.html` | Switch between both modes on one device. This shares the computer and browser. |
| `slh-wallet-tn10.zip` | All three pages, checksums and offline documentation. Extract before use. |

The HTML files need no server, npm installation or browser extension. Check all payloads against an independently trusted `SHA256SUMS.txt` before opening anything. A checksum detects altered bytes. A detached signature and an independently authenticated public key establish publisher identity. See [GPG instructions](docs/SIGNING.md). The existing v0.1.0 release remains separate.

## First payment

1. On the disconnected device, open the cold file and select **Create wallet**. Write down the 24 words in order, confirm them, set a strong wallet password and choose **Save wallet file**. Back up any optional BIP39 passphrase separately.
2. Reopen the encrypted file with the password and compare the complete address. Export **watch.json**. Transfer only this public descriptor to the online device. Receive test funds at the verified V2 address.
3. In the hot file, open `watch.json` and select **Refresh balance**. Choose one UTXO, enter another `kaspatest:` address and amount, review and save `unsigned.json`.
4. Offline, open the encrypted file and unlock with the password. Choose **Open drafts**, compare the recipient, amount, fee, change and input, then sign. Save the wRPC transaction. You can review and sign further drafts until the wallet locks.
5. Online, open `rpc-transaction.json`, choose **Verify transaction**, check the details again and confirm broadcast once. Record the transaction ID, export the [journal](slh-wallet/web/docs/JOURNAL.md) and use **Check status** to check selected-chain acceptance. Keep the original signed file private. After a timeout, never pay again with another input to resolve uncertainty.

**Upgrading from an earlier V2 page?** Choose **Restore from 24 words** once, supply the original optional passphrase, and create an encrypted file. The file password does not affect the address. V1 used a different redeem script and address. This release cannot spend V1 outputs.

## What the wallet supports

- One native v1 input, one payment and optional change back to the same script. **Max** spends the selected UTXO less the fee. V2 cannot merge inputs or add a fee payer. Request at least 1 TKAS per deposit where practical. For candidate acceptance, limit each test transaction to 1 TKAS.
- Default fee of 0.2 TKAS, maximum 0.25 TKAS and a fixed 400 CBU budget. The wallet separates model-spendable, policy-limited and excluded inputs and blocks change that fails its single-output test. Node fee estimates are advisory. Wait during congestion if the quote exceeds the cap.
- Up to 20 distinct drafts per offline selection. Each requires its own approval. Auto-lock defaults to five idle minutes and can be set from one to sixty minutes. Switching modes or hiding the signing page locks it.
- Two earlier V2 payments were observed in selected-chain Full acceptance records on TN10. See [the observations and their limits](docs/TN10.md). These transactions predate this release.

## Project map

| Path | What to read |
| --- | --- |
| [User guide](slh-wallet/web/README.md) | Backups, migration, daily use, file transfer and troubleshooting |
| [Security model](SECURITY.md) | Trust boundaries, limitations and safe reporting |
| [Wallet format](docs/VAULT.md) | Key derivation, password encryption and session lifecycle |
| [Transaction design](docs/PROTOCOL.md) | V2 binding, verification, fee model and authorization boundaries |
| [Build and review](docs/BUILD.md) | Local packaging, test commands and a manual review plan |
| [Release notes](CHANGELOG.md) | Changes and outstanding validation |
| [Script generator](slh-wallet/scriptgen.py) and [binding](slh-wallet/binding.py) | Kaspa Script bytecode and the payment message |
| [Browser source](slh-wallet/web/) and [Kaspa helpers](base/src/) | Offline worker, online client, page packer and network primitives |

The source repository includes an [offline test harness](docs/VM.md). The HTML wallet does not run a node or a consensus VM.

## License

SLH Wallet is available under the [MIT License](LICENSE). Keep the copyright and permission notice with copies or substantial portions, including redistributed HTML pages. The ZIP includes `LICENSE` for that purpose. Each HTML page retains the bundled libraries' own notices. See [third-party references](docs/BUILD.md#dependencies-and-attribution).
