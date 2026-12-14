# Changelog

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
