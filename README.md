# SLH Wallet V2

**[Open the mobile wallet](https://agang0311.github.io/slh-wallet/v2.0.3/) · [Download v2.0.3](https://github.com/agang0311/slh-wallet/releases/tag/v2.0.3) · [中文使用说明](docs/V2-DELIVERY.md)**

SLH Wallet uses SLH-DSA-SHA2-128s with a Kaspa L1 P2SH script and a 400 CBU budget. Each payment spends one UTXO, pays one recipient and returns any change to the original address.

| Wallet | Download or open | How to use it |
| --- | --- | --- |
| Cold | [Cold HTML](https://github.com/agang0311/slh-wallet/releases/download/v2.0.3/slh-wallet-cold.html) | Open on an offline device to create or restore a wallet, review payments and sign. |
| Hot | [Hot HTML](https://github.com/agang0311/slh-wallet/releases/download/v2.0.3/slh-wallet-hot.html) | Check balances, prepare drafts, verify signed transactions and broadcast. Only import public watch files, public records or signed transactions. |
| iPhone PWA | [Open in Safari](https://agang0311.github.io/slh-wallet/v2.0.3/) | Tap Share → Add to Home Screen. Enable “Open as Web App” if shown. Launch the new icon online and wait for “Home Screen app · Ready for offline use”. |
| Android 11+ | [Signed APK](https://github.com/agang0311/slh-wallet/releases/download/v2.0.3/slh-wallet-v2.apk) | Install the app with bundled wallet files and optional biometric unlock. |

All four wallets open in English by default. On mobile, tap **中文** to use Chinese or **English** to switch back. Changing language locks the wallet and keeps the current network. The app remembers your language on this device.

The standalone HTML wallets use Kaspa mainnet. Mobile starts on mainnet (`kaspa:`, KAS). Tap the network name to switch to TN10 (`kaspatest:`, TKAS). The networks use separate key derivation, encrypted wallets and broadcast records.

## Scan a recipient address

On the PWA or Android, unlock your wallet and tap **Scan QR** on the home screen or in **Send**. To read a screenshot, choose **Send → From photo**. The bundled decoder reads the QR locally. The wallet checks the network, address type and checksum, then fills only the recipient address. Enter the amount yourself, compare the full address and review the payment. Signing and broadcast each require separate approval.

## Offline startup on iPhone

“Browser tab” means the page is running in the browser. Open the icon on the Home Screen to finish setup there. If setup fails, reconnect and tap Retry. This restores missing application files and leaves wallet storage alone. Once cached, the wallet can open, unlock by password and show your receiving address offline. Live balances, history and payments require a connection. iOS can evict website data.

## Updating and moving wallets

Keep your old app and export an encrypted JSON backup of each wallet. Keep its password. Existing icons keep their original version. Install v2.0.3 from the new link. iOS may store data separately for each installation. Cold and Hot are unchanged. Install the APK over Android v2.0.0 or v2.0.1 without uninstalling first. It uses the same package and installation signing identity. The earlier TN10 preview is a separate app.

GitHub Pages cannot access wallets stored on the previous host. If a wallet is missing, select the original network, import its encrypted file and compare the full receiving address. Re-enable quick unlock if needed. Backups exclude passkeys, local broadcast records and node settings.

## Payments and status

Export `watch.json` from Cold. Use Hot to prepare `unsigned.json`. Review and sign the draft on Cold, then verify the signed transaction on Hot and confirm broadcast. On mobile, signing is local and broadcast requires a separate confirmation. V2 cannot combine small outputs. The fee cap is 0.25 KAS or TKAS per payment.

If broadcast is interrupted or the outcome is unclear, keep the signed file and check the original transaction ID before paying again. A node reply, mempool entry or block inclusion alone does not establish acceptance. Paying again with another input can result in a duplicate payment.

## Release scope

This experimental mainnet release has not had an independent security audit. The artifacts were packaged without a new browser, device, VM or live transaction test run. Historical TN10 results apply only to the builds and scenarios originally tested. GitHub Pages projects on `agang0311.github.io` share a browser origin. The mobile web wallet depends on trust in that origin, the browser and the device.

[Build instructions](docs/V2-BUILD.md) · [PWA](slh-wallet/web/pwa/README.md) · [Android](android/README.md) · [V2 protocol](docs/PROTOCOL.md) · [Security](SECURITY.md) · [Historical TN10 release](https://github.com/agang0311/slh-wallet/releases/tag/v0.1.2)

[MIT license](LICENSE). Third-party notices are embedded in the pages. The release includes SHA-256 checksums. Checksums alone cannot authenticate the publisher.
