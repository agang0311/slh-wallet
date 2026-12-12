# SLH Wallet user guide

**Version 0.1.1 · Kaspa Testnet 10 · Unsigned experimental candidate**

Use two devices if possible. Use only test funds and a fresh test backup. Keep the signing device disconnected, with browser extensions, cloud keyboards, clipboard synchronization and screen sharing disabled. An infected browser can steal secrets even without a network connection.

## Open the wallet

Use the reviewed candidate files. If you chose the ZIP, extract it first. Compare the HTML files with `SHA256SUMS.txt` obtained through a trusted channel. A checksum from the same compromised download location cannot authenticate the page.

Use a current browser to open the local file directly. A website, embedded preview or URL containing a query or fragment will be refused. On the Moto X40 running Android 13, select the downloaded HTML and choose **Open with → Chrome**. Chrome 158 passed the local `content:` checks. After saving the encrypted file, close the test tab, open the HTML again and select **Open wallet file**. If Recents is empty, use **Downloads** in the Android file picker. Unlock and compare the entire address before receiving any funds. File managers and browser versions vary. The older ZUI browser failed our native download check on this device. See [validation](../../docs/VALIDATION.md) for the tested scope.

## What to keep

| Item | Where it belongs | What it can do |
| --- | --- | --- |
| 24 English words | Private paper backup | Recreate the wallet with its original BIP39 passphrase, if any. |
| Optional BIP39 passphrase | Separate private backup | Changes the derived key and address. Every spelling can lead to a valid wallet. |
| `slh-….wallet.json` | Offline storage only | Contains password-encrypted signing material and a visible public key. A copy enables offline password guessing. |
| Wallet password | Separate from the encrypted file | Unlocks this file. It cannot recover a missing file or change the address. |
| `watch.json` | May go online | Public key, address and locking script. Anyone with it can track your activity. |
| `utxos.json` or `unsigned.json` | Online to offline | Untrusted snapshot or proposed payment. Check every field before signing. |
| `slh-tn10-journal.json` | Online device, private copy | Links attempted inputs to transaction IDs, times and status. Import your latest copy before retrying. |
| `rpc-transaction.json` or `signed.json` | Offline to online | Spend authorization. Anyone with either file may submit the payment. |

## Create or restore once

1. Open **slh-wallet-cold.html**. Wait for the public startup checks. Select **Create wallet** and **Generate 24 words**. Write down the numbered words before leaving the page. Hiding it or waiting past the timeout clears them.
2. Select **I wrote down all 24 words** and re-enter the backup. **Show** opens a multiline editor. Spaces or line breaks separate words. Spelling errors identify the word number.
3. Leave **Optional BIP39 passphrase** blank unless you intend to use one. If set, record it separately. Losing this value prevents recovery from the words alone.
4. Set a unique wallet password of at least 12 characters. Prefer a long randomly generated password. Enter it twice and choose **Create encrypted wallet**. The password is case-sensitive and spaces matter.
5. Click **Save wallet file** and confirm that the download exists. Store the encrypted file on the offline device. Record the full receiving address independently. Close the wallet, reopen the downloaded file, unlock and compare the entire address before receiving any test funds.
6. Select **Export watch.json**. Transfer this public file to the online device. Check the address again on both screens.

**Existing SLH V2 users** can start with **Restore from 24 words**. Use the original words and exact optional BIP39 passphrase. Set a new file password. Compare the recovered address with your existing V2 address before continuing. An older V1 backup yields a different address under V2. Old funds do not move automatically. Ordinary Kaspa wallets use different derivation rules.

**Lost password or lost file**. Restore from the original backup and set a new password. Keep the new file. There is no password reset service or recovery-word display after setup. A new file for the same address leaves every old copy usable with its own password. If signing material leaked, use a fresh test wallet with a new backup.

## Deposits and spendable inputs

Ask for at least **1 TKAS per deposit** where possible. This is guidance. Anyone can send smaller amounts. V2 cannot combine them or add a fee sponsor. Two 0.1 TKAS inputs can show 0.2 TKAS total and zero spendable value. The spendable figure sums individual input values before fees, assuming Max to P2PK at the displayed fee. Other recipient types and partial payments can cost more. Coinbase and covenant entries appear separately. Review the full outpoint before signing.

Page through eligible inputs 100 at a time. Nodes return an address-wide result. If the wallet reports an oversized response or refresh failure, stop and check a trusted indexed node independently. Never treat stale data as new or truncate a snapshot to make verification pass.

## Sign several payments with one unlock

Open **slh-wallet-hot.html**, choose **Open watch.json** and **Refresh balance**. Pick one eligible input for each payment. The displayed balance can include excluded coinbase or covenant-bound outputs. Choose another `kaspatest:` address, enter an amount with at most eight decimals, and review the draft. Save each draft separately. Use distinct inputs for independent payments.

**Max** sends the selected input minus its fee. For example, a 0.5 TKAS input and a 0.2 TKAS fee pay 0.3 TKAS in a single output. Editing the fee recalculates Max. Editing the amount exits Max. Changing the input clears the amount. Partial payments send change to this wallet. The wallet blocks change that cannot fund a modeled Max payment at the same fee. Reduce the payment, choose a larger input, or deliberately select Max. No remainder is silently added to the fee.

The node's normal rate is an uncertain estimate in sompi per gram. The default fee is 0.2 TKAS. If a quote exceeds the 0.25 TKAS wallet cap, wait and refresh. If the estimate is unavailable, compare another synced node. A low relay fee and excessive storage mass are separate issues. For the latter, try a larger output. Check the actual fee again on the cold screen before signing.

On the offline device, choose **Open wallet file**, select the encrypted JSON and unlock with the wallet password. Select **Open drafts** and choose up to 20 drafts. Alternatively, open `watch.json` first, load the drafts and unlock when prompted. This order helps on phones that hide the browser while choosing files.

For each payment, independently confirm the full recipient address, payment, fee, change and input. Expand **Input and technical details** to see the outpoint and local transaction ID. Choose the button showing the amount to sign. Unlocking alone never approves a payment. Save **one** signed format for each payment before moving on. For a batch, choose **Review next draft** until finished. Save all signed files before switching modes. The offline signer keeps no cross-batch record. Check your own records for previously signed inputs.

You can also choose **Save UTXOs** online, move `utxos.json` offline and choose **Import UTXOs** to compose the payment on the cold device. Refresh your input list after spending. A snapshot cannot prove that an output exists or remains available.

## Locking and timeouts

Choose **Auto-lock after** and select 1, 3, 5, 10, 15, 30 or 60 minutes. Five minutes is the default on a fresh page. The choice applies to the current tab. The unlocked countdown restarts on user input such as a key press or tap. Passive reading and scrolling alone may not reset it. Choose a longer interval before starting a slow operation.

**Lock now**, expiry, hiding the page and switching modes end the signing session. An interrupted signing operation must be reviewed again. A locked tab may keep the encrypted file, public address and pending draft. Use **Close wallet** to clear them. Save signed exports promptly. Timeouts and manual locking can discard unsaved results. Downloads may trigger background locking on mobile devices.

## Verify, broadcast and track

1. In the hot page open a signed file and choose **Verify transaction**. The client requests the current UTXOs, calculates the fee, reconstructs the witness and verifies the signature locally. It does not run a full Kaspa VM.
2. Compare the sender, recipient, amount, change, fee and transaction ID with the offline record. The ID alone omits witness data. Select **Confirm broadcast** only when the complete payment is correct.
3. Record the transaction ID. The page checks the input and authorization again and attempts one submission. If the response is uncertain, use **Check status** before making another payment. A second signature does not revoke the first. Export the journal after each attempt. On restart import it before verifying the original signed file. Only explicitly rebroadcast the identical transaction after fresh checks. A different signature can have the same ID. See [recovery and conflicts](docs/JOURNAL.md).
4. **Last 10** shows indexer history. Explorer links open `tn10.kaspa.stream`. Look for **Node accepted · Selected chain** when checking status. A matching submission ID, mempool entry or block inclusion alone is insufficient. Refresh after a possible reorganization.

## Combined page

`slh-wallet.html` starts offline. Switch to **Online wallet** with the public address, prepare a draft, disconnect the device and select **Go to offline signing**. Unlock with the password and review the draft. After signing, switch back to verify and submit. Switching never broadcasts automatically. The outer page can retain the encrypted file and idle preference in memory while the online child sees the public handoff. Switching destroys the active signer, so returning to offline mode requires unlocking again. **Clear session** online forgets the retained file. Closing the tab discards in-memory state.

## If something goes wrong

| Symptom | What to do |
| --- | --- |
| Wrong password or damaged file | Check the exact password and file. Keep an untouched copy. Restore with the backup if necessary. |
| Unexpected address | Stop. Check the original optional passphrase, network and V2 contract. Compare all characters against an independent record. |
| Worker unavailable or unlock interrupted | Use a current browser with secure randomness and sufficient memory. Argon2id needs 64 MiB plus browser overhead. |
| Input unavailable or fee too low | Refresh on another TN10 node and check all earlier attempts before preparing any new payment. |
| Status unknown | Keep the ID, wait and query again. Node history or indexer data may be incomplete. Avoid a second payment. |
