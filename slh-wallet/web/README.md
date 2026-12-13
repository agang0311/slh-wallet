# SLH Wallet user guide

**Version 0.1.2 · Kaspa Testnet 10 · Experimental unsigned release**

Use two devices if possible. Use only test funds and a fresh test backup. Keep the signing device disconnected, with browser extensions, cloud keyboards, clipboard synchronization and screen sharing disabled. An infected browser can steal secrets even without a network connection.

## Open the wallet

Use the reviewed candidate files. If you chose the ZIP, extract it first. Compare the HTML files with `SHA256SUMS.txt` obtained through a trusted channel. A checksum from the same compromised download location cannot authenticate the page.

Open the local file directly in a current browser. Avoid previews, embeds and URL parameters. On Android, try opening the file from **Downloads** in Chrome. Check that you can save, find and reopen files on your device. Check the version and scope in the [validation report](../../docs/VALIDATION.md). Device observations from 0.1.1 are historical.

In Hot, check the storage message before paying. **Persistent journal** uses this browser origin’s IndexedDB. **Session only** applies when the storage probe fails and always in Combined. Reloading or closing the tab loses session history. Import any missing [journal volumes](docs/JOURNAL.md) before paying. Reconcile 0.1.1 attempts separately because the old journal format cannot be imported.

## What to keep

| Item | Where it belongs | What it can do |
| --- | --- | --- |
| 24 English words | Private paper backup | Recreate the wallet with its original BIP39 passphrase, if any. |
| Optional BIP39 passphrase | Separate private backup | Changes the derived key and address. Every spelling can lead to a valid wallet. |
| `slh-….wallet.json` | Offline storage only | Contains password-encrypted signing material and a visible public key. A copy enables offline password guessing. |
| Wallet password | Separate from the encrypted file | Unlocks this file. It cannot recover a missing file or change the address. |
| `watch.json` | May go online | Public key, address and locking script. Anyone with it can track your activity. |
| `utxos.json` or `unsigned.json` | Online to offline | Untrusted snapshot or proposed payment. Check every field before signing. |
| `slh-tn10-journal-<batch>-<part>.json` | Online device, private copy | Links attempted inputs to transaction IDs, times and status. Keep every volume. |
| `rpc-transaction.json` or `signed.json` | Offline to online | Spend authorization. Anyone with either file may submit the payment. |

## Create or restore once

1. Open **slh-wallet-cold.html**. Wait for the public startup checks. Select **Create wallet** and **Generate 24 words**. Write down the numbered words before leaving the page. Hiding it or waiting past the timeout clears them.
2. Select **I wrote down all 24 words** and re-enter the backup. **Show** opens a multiline editor. Spaces or line breaks separate words. Spelling errors identify the word number.
3. Leave **Optional BIP39 passphrase** blank unless you intend to use one. If set, record it separately. Losing this value prevents recovery from the words alone.
4. Set a unique wallet password of at least 12 characters. Prefer a long randomly generated password. Enter it twice and choose **Create encrypted wallet**. The password is case-sensitive and spaces matter.
5. Click **Save wallet file** and confirm that the download exists. Store the encrypted file on the offline device. Record the full receiving address independently. Close the wallet, reopen the downloaded file, unlock and compare the entire address before receiving any test funds.
6. Select **Export watch.json**. Transfer this public file to the online device. Check the address again on both screens.

**Existing V2 wallet file**. Open it with its password and compare the entire address. To recover from words, choose **Restore from 24 words** with the exact original BIP39 passphrase, if any. Set a new file password. V1 outputs are unsupported. Ordinary Kaspa wallets use different derivation rules.

**Lost password or lost file**. Restore from the original backup and set a new password. Keep the new file. There is no password reset service or recovery-word display after setup. A new file for the same address leaves every old copy usable with its own password. If signing material leaked, use a fresh test wallet with a new backup.

## Deposits and spendable inputs

Ask for at least **1 TKAS per deposit** where possible. This is guidance. Anyone can send smaller amounts. V2 cannot combine them or add a fee sponsor. Two 0.1 TKAS inputs can show 0.2 TKAS total and zero spendable value. The spendable figure sums individual input values before fees, assuming Max to P2PK at the displayed fee. Hot checks its local journal at each balance refresh and excludes recorded inputs from that estimate and the draft choices. The address total still includes them. **View recorded payment** selects the first matching transaction. Refresh after activity in another tab. Cold has no journal and estimates from the supplied snapshot alone. Other recipient types and partial payments can cost more. Coinbase and covenant entries appear separately. Review the full outpoint before signing.

**Refresh balance** requests the whole address list. Hot validates it in a worker and displays eligible inputs 100 at a time. The address response and snapshot limits are 10,000 entries and 8 MiB. Parsing, time or device limits can intervene sooner. Treat a failed scan as an unavailable balance. Never truncate a snapshot.

**Watch changes** starts a read-only connection. Hot requests a subscription and a full snapshot, then requests another snapshot every minute. If the node declines the subscription, Hot can use snapshots alone. Notifications may be incomplete, so the cache is provisional. Hiding the page stops the feed and invalidates the cache. Returning can restart the feed with a fresh snapshot. Refresh after changing nodes or if the view remains stale. Payment checks always use separate reads.

## Look up one historical output

If a scan exceeds capacity or the UTXO index is unavailable, open `watch.json` in Hot and select **Look up one historical output**. Enter the funding transaction ID and zero-based output index. Supply its accepting block hash or leave it blank to let the public indexer locate the block. Choose **Check this output on TN10**.

Hot checks the node’s selected-chain Full record and attempts a live check. Review the exact outpoint before drafting. A single historical output cannot establish your balance or prove the input remains unspent. If you already have a signed file, open it directly for verification.

## Sign several payments with one unlock

For a normal payment, open `watch.json` in **slh-wallet-hot.html** and choose **Refresh balance**. Pick one eligible input, enter another `kaspatest:` address and an amount with up to eight decimals, then choose **Review draft** and **Save unsigned.json**. Use distinct inputs for independent payments.

**Max** sends the selected input minus its fee. For example, a 0.5 TKAS input and a 0.2 TKAS fee pay 0.3 TKAS in a single output. Editing the fee recalculates Max. Editing the amount exits Max. Changing the input clears the amount. Partial payments send change to this wallet. The wallet blocks change that cannot fund a modeled Max payment at the same fee. Reduce the payment, choose a larger input, or deliberately select Max. No remainder is silently added to the fee.

The node's normal rate is an uncertain estimate in sompi per gram. The default fee is 0.2 TKAS. If a quote exceeds the 0.25 TKAS wallet cap, wait and refresh. If the estimate is unavailable, compare another synced node. A low relay fee and excessive storage mass are separate issues. For the latter, try a larger output. Check the actual fee again on the cold screen before signing.

On the offline device, choose **Open wallet file**, select the encrypted JSON and unlock with the wallet password. Select **Open drafts** and choose up to 20 drafts. Alternatively, open `watch.json` first, load the drafts and unlock when prompted. This order helps on phones that hide the browser while choosing files.

For each payment, independently confirm the full recipient address, payment, fee, change and input. Expand **Input and technical details** to see the outpoint and local transaction ID. Choose the button showing the amount to sign. Unlocking alone never approves a payment. Save **one** signed format for each payment before moving on. For a batch, choose **Review next draft** until finished. Save all signed files before switching modes. The offline signer keeps no cross-batch record. Check your own records for previously signed inputs.

To compose offline, choose **Refresh balance** and **Save UTXOs** in Hot. Move `utxos.json` offline and choose **Import UTXOs** in Cold. Only a full address snapshot can be exported. Refresh after spending.

## Locking and timeouts

Choose **Auto-lock after** and select 1, 3, 5, 10, 15, 30 or 60 minutes. Five minutes is the default on a fresh page. The choice applies to the current tab. The unlocked countdown restarts on user input such as a key press or tap. Passive reading and scrolling alone may not reset it. Choose a longer interval before starting a slow operation.

**Lock now**, expiry, hiding the page and switching modes end the signing session. An interrupted signing operation must be reviewed again. A locked tab may keep the encrypted file, public address and pending draft. Use **Close wallet** to clear them. Save signed exports promptly. Timeouts and manual locking can discard unsaved results. Downloads may trigger background locking on mobile devices.

## Verify, broadcast and track

1. In Hot, open `rpc-transaction.json` or `signed.json` and choose **Verify transaction**. Hot checks the input independently of the displayed balance, rebuilds the payment and verifies the signature locally.
2. **Advanced verification** is available only for an address scan capacity limit or missing UTXO index. You can supply the funding transaction’s accepting block before verification. A synced TN10 node must establish the original amount, script and eligibility from a selected-chain Full record. Check the block, observation time and outpoint. Consent separately only if you accept that the input may already be spent. A missing, mismatched or ineligible live input blocks either path.
3. Compare sender, recipient, amount, change, fee, outpoint and TXID with the offline record. Record the TXID. Review expires after two minutes. Hiding the page, changing nodes or choosing **Cancel review** requires fresh verification.
4. In session mode, accept the storage warning to request an `unknown` backup before submission. Confirm once. Hot repeats the checks, records the attempt and submits at most once. Check that the download succeeded. Use **Export journal** and **Save next volume** until the batch ends.
5. Choose **Check status** and look for **Node accepted · Selected chain**. A matching TXID from submission, **Last 10** indexer history or a pool entry alone cannot establish acceptance. Recheck after a possible reorganization. If uncertain, wait and follow [journal recovery](docs/JOURNAL.md). Never sign a replacement or pay again from another input to resolve uncertainty.

## Combined page

`slh-wallet.html` starts in Cold. Go online with the public address, review a draft, disconnect and choose **Go to offline signing**. Hot stops watching and passes the public wallet descriptor and optional draft. **No snapshot, cache or journal goes to Cold.** The shell retains the session journal for Hot and can restore the encrypted file and idle preference to Cold. Unlock again to sign. Save the signed file before returning to Hot for review. Switching never broadcasts. **Clear session** in Hot forgets the retained wallet file but preserves the journal.

## If something goes wrong

| Symptom | What to do |
| --- | --- |
| Wrong password or damaged file | Check the exact password and file. Keep an untouched copy. Restore with the backup if necessary. |
| Unexpected address | Stop. Check the original optional passphrase, network and V2 contract. Compare all characters against an independent record. |
| Worker unavailable or unlock interrupted | Use a current browser with secure randomness and sufficient memory. Argon2id needs 64 MiB plus browser overhead. |
| Input unavailable or fee too low | Refresh on another TN10 node and check all earlier attempts before preparing any new payment. |
| Status unknown | Keep the ID, wait and query again. Node history or indexer data may be incomplete. Avoid a second payment. |
