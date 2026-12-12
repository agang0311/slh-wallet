# V-01 desktop Chromium acceptance

Run from the repository root against a directory containing the three built files `slh-wallet-cold.html`, `slh-wallet-hot.html` and `slh-wallet.html`. The runner copies those exact bytes into a fresh private directory and opens each page via `file:`. The report identifies the inputs by SHA-256. The runner uses the repository's English word list, address encoder, amount formatter and TN10 endpoint list. It does not build the wallet or install packages.

The local harness uses Node 22, Playwright 1.63.0 and `/usr/bin/chromium`. Make `playwright` available to Node or set `SLH_PLAYWRIGHT` to the absolute path of a separate trusted installation (the directory containing Playwright's `package.json`). Use trusted local HTML only. Keep the browser process isolated from personal data and use a disposable environment with outbound networking disabled where available.

## Run

For a browser-only run, pass the HTML directory. The runner writes a single JSON object to standard output. Use the exit code and top-level `status` together. A failure stops the run, lists the failing step and includes only script line references for diagnosis. Later steps remain untested.

```sh
umask 077
node tools/browser/desktop.mjs ./slh-wallet > desktop-report.json
```

For a private handoff, set `PRIVATE_DIR` to the caller's existing private directory. It must belong to the current user, have no group or other permissions and use a path without symlinks. A fresh directory from `mktemp -d` works. Pass the extracted candidate directory in place of `./slh-wallet` when testing packaged files.

```sh
umask 077
node tools/browser/desktop.mjs ./slh-wallet --private-dir "${PRIVATE_DIR:?}" > desktop-report.json
```

After all browser checks pass, this option saves the exact two cold `signed.json` downloads as `two-output.signed.json` and `single-output.signed.json` with mode `0600`. Existing files are never overwritten. Keep both outside the repository, evidence and release directories. Delete them after the independent checks. Locking a wallet cannot revoke a signed file. The runner does not invoke a VM or Python verifier.

Each run generates fresh synthetic words, passwords, addresses and outpoints. The report contains environment data, HTML hashes, check outcomes, mock counters and aggregate amounts. It omits addresses, identifiers, secrets, encrypted files, witness bytes and signed file hashes. Keep tracing, screenshots, recording, core dumps and verbose protocol logging disabled. Temporary browser downloads are removed on normal completion and handled failures. After a forced termination, treat any remaining `/tmp/slh-desktop-*` directory from the run as sensitive.

## What the checks exercise

- The standalone cold startup check runs in a real blob Worker. The runner observes enforced `connect-src` violations on the cold pages and `worker-src` violations on the hot pages. It verifies the single active frame, hot frame origin isolation, exact public handoff, cold Worker closure and locked return in the combined page.
- The UI generates 24 words. Node independently checks the BIP39 entropy checksum. The UI rejects a flipped checksum, saves and reopens a wallet, restores with a different file password and derives a different identity with a different BIP39 passphrase. The fallback case hides `crypto.subtle` only in the Worker and checks the resulting identity. Wrong passwords, altered ciphertext and a different valid watch identity must fail.
- The hot refresh receives 1,004 synthetic UTXOs and a mock normal rate of 100 sompi/g. Both pages must classify the amounts, switch to page 11 and select eligible input 1,001. The draft created from the cold snapshot must match the hot draft. Invalid JSON, duplicate fields, unexpected markup, oversized input, amount and integer bounds, unsafe change, excessive fees and duplicate outpoints are rejected before signing.
- Two independent drafts require two separate UI approvals. The runner checks the review, recomputes the V2 digest using Node SHA-256 and compares both exported transaction formats. A separate test changes the payment in the message to the signer while preserving the reviewed digest and ID. The Worker must reject it.
- The hot page imports each format for each payment, reconstructs the transaction against the simulated live input and displays the matching review. A corrupted signature and changed RPC storage mass must fail. After verification, the runner removes the target input or lowers it by one sompi, then clicks the manual confirmation button. It requires a fresh sink and UTXO read, a failed review, disabled submission and no journal attempt.
- The runner observes Chromium Worker targets during manual locking, restore cancellation, backgrounding during unlock, the file chooser, signing cancellation, inactivity and mode switching. One additional real signing completion is held in the document until cancellation, then delivered to the old handler. It must produce no export.

| Independent synthetic input | Payment | Change | Fee | Outputs |
| --- | --- | --- | --- | --- |
| 1 TKAS | 0.30 TKAS | 0.50 TKAS | 0.20 TKAS | 2 |
| 0.55 TKAS | 0.35 TKAS | 0 | 0.20 TKAS | 1 |

## Network and coverage limits

All browser contexts are offline. Chromium uses a failing proxy and DNS rules. Request routing rejects external traffic, the service worker API is disabled before page scripts run and WebSocket routes never connect to a server. Only the standalone hot page can use the in-memory TN10 read stub. Unknown methods, unexpected traffic and any `submitTransaction` call fail the suite. No real node or indexer is contacted.

Headless Playwright supplies files through the Chromium chooser event. Background tests override `document.hidden` and dispatch `visibilitychange`. Timeout tests advance the page clock by 61 seconds while the Worker uses its own clock. These simulations do not establish native OS picker, suspend, physical Android, `content:` or independent Worker timer behavior. Browser checks also do not establish VM acceptance, TN10 acceptance or physical separation. Use a physically offline device for actual cold operation.
