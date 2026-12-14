# Changelog

## 2.0.3 · Scan recipient addresses

- Use **Scan QR** on the PWA and Android home screen or in **Send**. Use **From photo** to select an image. Images are decoded locally with the existing bundled QR library.
- Check the address checksum and current network. Fill only the address and require manual amount entry. Keep payment review, signing and broadcast separate.
- Android now requests optional camera access on demand. Cold and Hot are unchanged. No new device or payment tests were run.

## 2.0.2 · Home Screen offline setup

- Launch the [PWA](https://agang0311.github.io/slh-wallet/v2.0.2/) directly at the version directory. Cache the same verified HTML for both that address and `index.html`.
- Distinguish Safari tabs from the Home Screen app. Show offline readiness inside the app only after its service worker controls the page and verifies the cached files. Retry can restore missing static assets using the release hashes.
- Keep prior installations intact. Cold, Hot and Android downloads are unchanged from v2.0.1. iPhone offline launches have not been tested for this release.

## 2.0.1 · English by default

- Open the PWA and Android wallet in English on first launch, regardless of system language. Select 中文 in the header to switch to Chinese. The app remembers this choice across launches and networks.
- Keep the V2 payment format, wallet derivation, network defaults and Android signing identity. The standalone Cold and Hot downloads are unchanged.
- Use the [v2.0.1 PWA](https://agang0311.github.io/slh-wallet/v2.0.1/) for the new interface. An installed v2.0.0 shortcut keeps opening its original version.

## 2.0.0 · Kaspa mainnet and TN10

- Ship standalone mainnet Cold and Hot HTML files, a versioned [PWA](https://agang0311.github.io/slh-wallet/v2.0.0/) and an Android 11+ APK. The mobile apps default to mainnet and support switching to TN10.
- Separate network-specific key derivation, V2 payment domains, wallets, local records and nodes. Keep single-input payments, 400 CBU and explicit signing and broadcast steps.
- Add mobile multi-wallet management, optional biometric unlock, automatic fee calculation, address history and custom WSS JSON wRPC endpoints. See the [migration guide](docs/V2-DELIVERY.md).
- No new application tests or live payments were run for this release. Earlier TN10 evidence covers historical builds only.

## 0.1.3 · Local unsigned Testnet 10 candidate

- Refresh balances manually. Keep bounded address reads and one optional historical output lookup.
- Replace leases, archiving and multi-volume backups with optional browser storage and simple JSON exports. Previous attempts produce warnings. Old journals do not migrate.
- Check status by TXID. A retry requires the original signed file, fresh verification and confirmation. No automatic resubmission or cross-tab exclusion.
- Retain the V2 script, address, digest, 400 CBU, SLH-DSA-SHA2-128s, wallet derivation and encrypted file format.

Historical TN10 work is separate from 2.0.0. Earlier source, tools and release records remain available at the original [GitHub tags](https://github.com/agang0311/slh-wallet/tags).
