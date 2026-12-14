# SLH Wallet V2 · Web

For v2.0.1 use [the mainnet Cold and Hot guide](../../docs/V2-DELIVERY.md), [the mobile PWA](pwa/README.md) and [the release build commands](../../docs/V2-BUILD.md). The `deliver.mjs` entry point builds the mainnet pair. The original `pack.mjs` produces TN10 files for historical development.

## Historical 0.1.3 TN10 guide

Use only disposable Kaspa Testnet 10 funds. Check [validation coverage](../../docs/VALIDATION.md) and [security](../../SECURITY.md). Open the verified local HTML directly in your browser.

## Create or restore offline

1. On a disconnected device, open `slh-wallet-cold.html`. Choose **Create wallet**, write down the 24 words in order and confirm them. Hiding the page can clear unsaved words. For recovery choose **Restore from 24 words**.
2. If you use a BIP39 passphrase, back it up separately. Even a typo derives a different wallet. The wallet file password is separate. Use a unique password of at least 12 characters.
3. Save the encrypted wallet, close and reopen it, unlock and compare the full address. Export `watch.json`. Only this public file is needed online to receive funds. Keep the password, words, passphrase and encrypted file offline.

**Lock now**, hiding the page, switching modes and idle timeout end the signing session. The default is five minutes. **Close wallet** also forgets the encrypted file in the tab. Save each signed file promptly.

## Pay

1. In `slh-wallet-hot.html`, open `watch.json`. Compare the address with Cold. Choose **Refresh balance**. Each refresh requests the complete address list. Eligible inputs appear 100 per page. No background updates occur.
2. Choose one input and enter a `kaspatest:` recipient, amount and fee. **Max** sends the input less the fee. Change returns to your address. The default fee is 0.2 TKAS, capped at 0.25 TKAS. Check the estimate. If change would be too small, reduce the payment or deliberately choose Max. Select **Review draft** and **Save unsigned.json**.
3. In Cold, unlock and choose **Open drafts**. Compare the complete recipient, payment, input, change and fee independently. Sign each draft separately. You can select up to 20 distinct inputs in one batch. Save `rpc-transaction.json` or `signed.json`. Anyone holding either file can broadcast it.
4. In Hot choose **Open signed transaction** and **Verify transaction**. Compare the details again and keep the TXID. In temporary mode, save the public record before sending and accept the storage warning. Confirm once. The review expires after two minutes or when cancelled, hidden or changed.
5. Use **Check status**. A submission reply or mempool entry alone cannot establish selected-chain acceptance. A later reorganization can change the answer.

## If a payment is uncertain

Keep the original signed file. Wait and query the TXID again. To retry, reopen that exact file, verify again and compare the TXID, input and RPC SHA-256 fingerprint. A different signature cannot cancel the first one. Using a different input could pay twice. Warnings cannot cover every tab or device.

**Broadcast records** shows one public record per TXID. **Save this page** exports up to 50 rows as a JSON array. Imports accept up to 1,000 records and 1 MiB, skipping existing TXIDs. Imported outcomes are unverified. Review old wallet versions separately. A record cannot restore a signed file.

Standalone Hot uses browser storage if available. If a write fails, submission stops. You can explicitly switch to temporary records. Combined always uses temporary records. Reloading or closing loses them. At 1,000 temporary records, save the pages and check uncertain payments before clearing. Verify actual downloads yourself.

## When the address list is unavailable

A missing UTXO index or a scan above 10,000 entries or 8 MiB may prevent a balance lookup. Open **Advanced · Look up one output**. Enter the funding TXID and zero-based output index. Supply its accepting block hash or let the indexer locate it. Hot checks the historical output and tries a live read. You can also open a signed file directly.

Only a verified historical output with an explicit capacity or missing-index error can reach advanced confirmation. **The output may already be spent.** Missing, mismatched or ineligible live inputs stop the operation. If history is pruned or the node is unavailable, try another synced TN10 node.
