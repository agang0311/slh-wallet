# SLH Wallet 0.1.0

A local, single-file wallet for experimenting with **SLH-DSA-SHA2-128s on Kaspa Testnet 10**. It uses one fixed P2SH address and a stateless hash-based signature for each payment. The redeem script checks the signature and the transaction fields using existing Kaspa Script operations.

> **Testnet only.** Use a disposable test backup. Never enter recovery words from a wallet holding real assets. The software is unaudited. Browser, mobile and encrypted-wallet acceptance testing for this release is **NOT_RUN**.

[Download v0.1.0](https://github.com/agang0311/slh-wallet/releases/tag/v0.1.0) · [User guide](slh-wallet/web/README.md) · [Security](SECURITY.md) · [Build instructions](docs/BUILD.md) · [TN10 observations](docs/TN10.md)

## Choose a download

| File | Use it for |
| --- | --- |
| [slh-wallet-cold.html](https://github.com/agang0311/slh-wallet/releases/download/v0.1.0/slh-wallet-cold.html) | Create, restore, unlock and sign on a disconnected device. |
| [slh-wallet-hot.html](https://github.com/agang0311/slh-wallet/releases/download/v0.1.0/slh-wallet-hot.html) | Check public balances, prepare payments, verify signatures, broadcast and track acceptance. |
| [slh-wallet.html](https://github.com/agang0311/slh-wallet/releases/download/v0.1.0/slh-wallet.html) | Switch between both modes on one device. This shares the computer and browser. |
| [slh-wallet-tn10.zip](https://github.com/agang0311/slh-wallet/releases/download/v0.1.0/slh-wallet-tn10.zip) | All three pages, checksums and offline documentation. Extract before use. |

The HTML files need no server, npm installation or browser extension. Save them locally, compare their SHA-256 values with the [manifest](slh-wallet/SHA256SUMS.txt) from a trusted copy, and open the files directly in a current browser. The GitHub source archives contain the build inputs. Use the release assets for ready-to-open pages.

## First payment

1. On the disconnected device, open the cold file and select **Create wallet**. Write down the 24 words in order, confirm them, set a strong wallet password and choose **Save wallet file**. Back up any optional BIP39 passphrase separately.
2. Reopen the encrypted file with the password and compare the complete address. Export **watch.json**. Transfer only this public descriptor to the online device. Receive test funds at the verified V2 address.
3. In the hot file, open `watch.json` and select **Refresh balance**. Choose one UTXO, enter another `kaspatest:` address and amount, review and save `unsigned.json`.
4. Offline, open the encrypted file and unlock with the password. Choose **Open drafts**, compare the recipient, amount, fee, change and input, then sign. Save the wRPC transaction. You can review and sign further drafts until the wallet locks.
5. Online, open `rpc-transaction.json`, choose **Verify transaction**, check the details again and confirm broadcast once. Record the transaction ID. Use **Check status** to check selected-chain acceptance.

**Upgrading from an earlier V2 page?** Choose **Restore from 24 words** once, supply the original optional passphrase, and create an encrypted file. The file password does not affect the address. V1 used a different redeem script and address. This release cannot spend V1 outputs.

## What the wallet supports

- One native v1 input, one payment and optional change back to the same script. **Max** spends the selected UTXO less the fee. There is no 1 TKAS application cap or multi-input consolidation.
- Default fee of 0.2 TKAS, maximum 0.25 TKAS and a fixed 400 CBU budget. Mass and relay quotes are estimates. Small change may cost more to spend than it is worth.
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

This repository contains the browser wallet and its build inputs. It does not bundle a node or a consensus VM. See [third-party references](docs/BUILD.md#dependencies-and-attribution) for standards, libraries and notices.
