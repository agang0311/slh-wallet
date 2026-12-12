# SLH Wallet 0.1.1 candidate validation

**Unsigned TN10 candidate**, tested on 2026-12-12 UTC (2026-12-13 UTC+8). The validation baseline was `ddcbd75a68aef9519fa0681788bb233b4ea3e520`. See the [reviewed build inputs](../evidence/supply/reviewed/inputs.sha256) and [public evidence](../evidence/README.md). Local tests used disposable synthetic data and public vectors. The live test used a separate disposable TN10 wallet funded by the tester. The source workspace contains full logs in `evidence/`. All relative commands start at the source root. See [audit response](AUDIT-REMEDIATION.md) for residual risks.

## Evidence by scope

| Scope | Result | Evidence in source workspace |
| --- | --- | --- |
| Vault, policy, journal, malformed files and browser module tests | PASS | 38/38 Node tests. `evidence/supply/reviewed/build-{1,2}.log` contains each clean run. |
| V2 compatibility | PASS | `slh-wallet/web/v2-baseline.json`, `policy.test.mjs` and the packer compare 5 public keys, complete Python/JS scripts, hashes, addresses, SPKs, 10 digests, template and fixture hashes. The signer and derivation code remain unchanged. |
| Populated rusty-kaspa VM and adversarial checks | PASS | 144/144 in `evidence/vm/tests.jsonl` and again in `rerun.jsonl`. The same suite was repeated. |
| Budget and samples | PASS | `evidence/vm/bounds.jsonl`, `samples.jsonl`, `recheck.jsonl`, `summary.jsonl`. Both independent 1,000-signature samples passed. |
| Desktop Chromium | PASS | 31/31 in `evidence/local/desktop.json`. Offline browser contexts and read-only simulated RPC. |
| Real VM on two desktop downloads | PASS | `evidence/vm/browser-exports.jsonl`. Both signed files from one key verified with independent implementations and the populated engine. |
| Android `file:` subset | PASS | 18 checkpoints in `evidence/local/android-file.json`, including real Worker signing and background locking. File transfer was simulated. |
| ZUI Chromium 97 `content:` and native download | FAIL | `evidence/local/android-content.json`, `android-download.json`. No reliable startup over the tested media URI and no expected file in Downloads. |
| Android Chrome 158 on Moto X40 | PASS | `evidence/moto/` has 9 native workflow checks, 19 signing checks and 11 hot and combined checks. See [device results](#physical-android-tests). |
| Live mobile broadcast, Firefox and iOS | NOT_RUN | Real payments used the desktop candidate. No claim about other platforms. |
| TN10 live read-only checks | PASS | `evidence/local/rpc.json`, `tn10-read.json`. Three synced v2.1.0 nodes answered the hot HTML. |
| TN10 receipt, payment, change spend and Full acceptance | PASS | [Candidate transactions](TN10-CANDIDATE.md) and public records under `evidence/followup/`. |
| Project license | PASS | [MIT](../LICENSE) in source and ZIP. Third-party notices retained. |
| Publisher identity | BLOCKED | See [GPG template](SIGNING.md) and [audit response](AUDIT-REMEDIATION.md). |

## Files and reproducibility

The following hashes identify the tested HTML. Compare each with the staged outer manifest. The ZIP contains this report. Its own SHA-256 is recorded outside it in `SHA256SUMS.txt` and `build-info.json`.

```text
3c4d5eae29196704a7e0f03872c44add455038be3b7601fe6fff2f5b31abc953  slh-wallet-cold.html
f6c6b16173287d25a0574e558997502b3e7d7fd562f77efda25b9a31a6e06e0f  slh-wallet-hot.html
6c1fe9ca2bcd251e69df8c3b1174377944459a2631785e5d130ab5af8d05f4f4  slh-wallet.html
```

Linux x86_64, Node 22.23.2, npm 10.9.8, Python 3.13.5, OpenSSL 3.5.10, Rust 1.93.1, GnuPG 2.4.7. See [BUILD.md](BUILD.md) for clean environment details, pinned package records, advisory report and historical asset review. The audit found zero reported advisories on 2026-12-12 UTC. Locked cryptographic dependencies were retained.

```sh
set -eu
OUT=evidence/supply/candidate-v011
python3 -B tools/release/candidate.py "$OUT"
python3 -B tools/release/verify.py "$OUT/dist" --checksums-only
sha256sum --strict --check "$OUT/inputs.sha256"
cmp "$OUT/packages.json" evidence/supply/audit-0.1.1/packages.json
(cd "$OUT/dist" && sha256sum --strict --check SHA256SUMS.txt)
```

For a repeat build use a new `OUT`. Each isolated source copy runs `npm ci --prefix slh-wallet/web --ignore-scripts --no-audit --no-fund`, `npm test --prefix slh-wallet/web` and `npm run --prefix slh-wallet/web build`. Both sets of bytes must match before staging. Independently verify the archive and hashes after staging. These checks do not authenticate the publisher.

## Offline VM and desktop

The [VM report](VM.md) gives the exact revision, flags, source references, static proof, case breakdown and full reproduction commands. The suite contains 90 real VM cases, 2 covenant-context rejections, 7 adapter rejections and 45 comparisons. In the initial run 165 CBU sufficed for one measured payment and 164 failed. Each new random payment can have a different boundary. The canonical bound is 2,589,626 units including conservative overcharges, leaving 1,420,373 of 4,009,999 units. The two observed maxima were 1,764,670 and 1,778,005 units. Neither sample establishes the bound.

Chromium 156.0.8078.149 with Playwright 1.63.0 opened local files in isolated headless contexts. The checks observed enforced CSP violations, blob Worker creation and closure, checksum and recovery, passphrase changes, the fallback with SubtleCrypto hidden, wrong credentials, altered vaults, mismatched identities, canceled and stale replies, per-draft approval, independent review digests, both export formats and hot preflight failure if the input changed or disappeared. The combined page sent only the expected public handoff to the sandboxed hot frame and returned locked. The picker, visibility and time jumps used browser automation. No RPC write was allowed. See `tools/browser/README.md` for instrumentation and path requirements.

```sh
set -eu
umask 077
DIST=evidence/supply/candidate-v011/dist
D=$(mktemp -d)
trap 'rm -f "$D/two-output.signed.json" "$D/single-output.signed.json"; rmdir "$D"' EXIT
(cd vm && ./build.sh && python3 -B verify_logs.py)
node tools/browser/desktop.mjs "$DIST" --private-dir "$D" > desktop-report.json
python3 -B vm/browser_exports.py "$D" > browser-exports.jsonl
```

The two synthetic inputs were independent. They were 1 TKAS paying 0.30 with 0.50 change and 0.55 TKAS paying 0.35 without change. Each fee was 0.20 TKAS. The probe recomputed the public key slots, script, input SPK, digest, canonical witness, transaction ID and masses. It required the same signing identity and different messages. No synthetic signed download is distributed.

## Physical Android tests

### Google Chrome on the Moto X40

On 2026-12-12 UTC the XT2301-5 running Android 13 used Google Chrome 158.0.8127.107 (`com.android.chrome`, armeabi-v7a). Google Play repeatedly stalled at 7%. The test installation used four APK splits from APKPure. Before installation, `apksigner verify --verbose --print-certs` verified v3 signatures and source stamps for all four splits. The signing key fingerprint matched a Google release certificate published in [Google's asset links](https://www.google.com/.well-known/assetlinks.json). The source stamp matched the preinstalled Google Play services APK. All installed APK hashes matched the verified files. The hashes are in `evidence/moto/chrome-apk.json`. Chrome was listed in Google's Android stable rollout. No Android packages are included here. Use a current supported Chrome installation from a trusted source.

- `native.json` records 9 checks. All three candidate pages and the published 0.1.0 cold page opened as local `content://media/external/file/…` documents. The cold page created and locked a disposable wallet. A touch event triggered a real Chrome download. After closing all cold test tabs, a fresh tab used the system picker to open that exact file. The address matched before and after password unlock. Opening the hot page caused a background lock. The temporary vault was removed. An earlier attempt stopped at an empty Recents view (`recent-attempt.json`). The successful run selected the file from Downloads.
- `sign-extended.json` records 19 checks including enforced cold CSP, creation, recovery with another password, password and ciphertext failures, wrong watch identity, cancellation, a simulated clock jump during signing, fresh unlock, two separate approvals and a real tab switch during signing. This run used synthetic in-page files and intercepted download Blobs separately from the system picker test.
- `modes.json` records 11 checks. The combined page terminated its signing Worker, handed only a public watch descriptor and empty transaction and journal fields to the sandboxed hot frame, and returned locked at the original address. The standalone hot page reconstructed the first public candidate transaction using simulated RPC. A simulated spent input on the second read prevented submission. The phone never sent a transaction.

The device was attached to a debugger. These results apply to this Chrome version and opening path. They do not establish physical isolation, operating system security, or support across Android browsers. The [live payments](TN10-CANDIDATE.md) used desktop Chromium.

To repeat from source with the public evidence present, point `SLH_MOTO_V010` at the published cold HTML and use only a dedicated ADB test phone with Chrome open. The test runners use Chrome DevTools and Android UI automation. The staging script checks the baseline hash and the candidate manifest. Use a fresh local workspace each time. Run cleanup before removing the forwarding rule, including after a failed test.

```sh
export SLH_MOTO_DIR=$(mktemp -d)
export SLH_MOTO_DIST=evidence/supply/candidate-v011/dist
export SLH_MOTO_V010=/path/to/v0.1.0/slh-wallet-cold.html
adb forward tcp:0 localabstract:chrome_devtools_remote > "$SLH_MOTO_DIR/port"
node tools/acceptance/moto.mjs stage
for k in legacy hot combined cold; do node tools/acceptance/moto.mjs launch "$k"; done
node tools/acceptance/moto-native.mjs
node tools/acceptance/moto-sign.mjs
node tools/acceptance/moto-modes.mjs
node tools/acceptance/moto.mjs cleanup
adb forward --remove "tcp:$(head -1 "$SLH_MOTO_DIR/port")"
```

### Earlier ZUI browser observations

Android XT2301-5, Android 13, `com.zui.browser` 9.0.1.0_slb_rls, embedded Chromium 97.0.4692.70. At the time, only this browser resolved web intents. It lacks `structuredClone` and `AbortSignal.throwIfAborted`. Earlier builds stopped at the startup guard. Explicit field copies and a cancellation check enabled testing without relaxing local-origin, Worker, randomness or CSP requirements. The tested engine is obsolete. Avoid using it for secrets.

For the `file:` run all three local pages loaded. On the offline page a local data URL fetch produced an enforced CSP violation. A fresh 24-word backup restored with another password to the same identity. Wrong passwords and modified ciphertext failed. Two synthetic drafts required individual approval. Cancellation required another unlock. Opening the hot page in another tab caused a real background lock. This test used synthetic `File` objects and intercepted download Blobs in page memory. The device was connected for debugging. Physical air-gap behavior was not tested.

The separate `content://media/external/file/1000000541` run failed to reach the ready state. The debugging target remained in loading state and a renderer disconnect was observed during investigation. Its cause is unresolved. The separate native file test invoked **Save wallet file** on a synthetic locked account. After ten seconds the expected file was absent from `/sdcard/Download`. Other destinations or prompts were not ruled out. The Chrome checks above subsequently covered these flows on the same device. Do not transfer credentials to the hot device to work around this failure.

The same-device comparison (`tools/acceptance/android-compare.mjs`, `evidence/followup/android-compare.json`) used the published 0.1.0 cold HTML with SHA-256 `d7a59f51fe6430aa483303e9a066e29eb65057d25bd99aedda004bf11fcf7dff` and the candidate. The installed Android System WebView was 157.0.8103.50. The ZUI browser itself reported Chromium 97. On `file:` the older wallet stopped at the missing `structuredClone` check, while the candidate reached the creation screen. ZUI was not registered for this `content:` HTML intent. The earlier failure used an explicitly forced component. The registered Android HTML preview did not show the ready screen at the observation time for either file. Other devices, browsers and opening workflows may behave differently. Neither result demonstrates a regression from a working 0.1.0 setup.

A second save check (`tools/acceptance/android-tap.mjs`, `evidence/followup/native-second.json`) tapped the visible button on the phone and observed the page's save handler. After about 30 seconds the exact filename was absent from both Downloads and the media index. This does not rule out private storage, renaming or different browser handling. The download implementation is unchanged from 0.1.0. The earlier 0.1.0 startup failure prevented a like-for-like download comparison on this device.

On a dedicated Android test device, use the ADB commands below only for these local test files. Select the actual system browser, its debugging socket and the corresponding media ID on that device. Run `android.mjs` with the cold file in the foreground for `file` and with the content URI in the foreground for `content`. Reopen a fresh cold file before the download test. The runner requires the browser package used above. See `tools/browser/android.mjs` and `android-download.mjs`.

```sh
DIST=evidence/supply/candidate-v011/dist
for name in slh-wallet-hot.html slh-wallet.html slh-wallet-cold.html
do
  hash=$(sha256sum "$DIST/$name" | cut -c1-10)
  path="/sdcard/Download/audit-$hash-$name"
  adb push "$DIST/$name" "$path"
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$path"
  adb shell am start -a android.intent.action.VIEW -d "file://$path" -t text/html -p com.zui.browser
done
PID=$(adb shell pidof com.zui.browser)
PORT=$(adb forward tcp:0 "localabstract:webview_devtools_remote_$PID")
node tools/browser/android.mjs "$DIST" "$PORT" "${MEDIA_ID:?}" file
adb shell am start -a android.intent.action.VIEW -d "content://media/external/file/$MEDIA_ID" -t text/html --grant-read-uri-permission -n com.zui.browser/com.lenovo.browser.BrowserActivity
node tools/browser/android.mjs "$DIST" "$PORT" "$MEDIA_ID" content
adb shell am start -a android.intent.action.VIEW -d "file://$path" -t text/html -p com.zui.browser
node tools/browser/android-download.mjs "$DIST/slh-wallet-cold.html" "$PORT"
adb forward --remove "tcp:$PORT"
```

## Current TN10 acceptance

`node tools/browser/tn10-read.mjs evidence/supply/candidate-v011/dist` uses the hot page with a public synthetic watch descriptor and only four read methods. `vector-10.kaspa.green`, `quark-10.kaspa.red` and `electron-10.kaspa.stream` each returned `testnet-10`, v2.1.0, zero UTXOs for that fixture and a normal estimate of 100 sompi/g. This fixture has no spending key. Never fund it. An earlier five-node probe also recorded two connection failures. These observations establish read access only.

The subsequent funded workflow passed. See [live payment evidence and exact observations](TN10-CANDIDATE.md). The [earlier V2 observations](TN10.md) predate this build.

For a separately authorized repeat, use the verified candidate HTML and a new dedicated disposable TN10 wallet. Save, close and reopen its vault, compare the entire address and export only its public watch descriptor. Obtain one authorized non-coinbase, non-covenant UTXO of 1 TKAS. Keep every test transaction within 1 TKAS. The executed two-step test paid 0.30 with 0.50 change and 0.20 fee, then spent **that change** with Max for 0.30 and a 0.20 fee. Stop if actual conditions would require changing the limit. Never reuse the disposable test address.

For both payments use the hot live draft, cold review and signed exports, local VM on the exact signed DTO, hot RPC reconstruction and explicit confirmation. Reconcile the selected-chain `GetVirtualChainFromBlockV2` Full record against the actual transaction on two trusted nodes. Save sanitized public evidence with UTC time, network, node version, source and HTML hashes, input outpoint and amount, ordered output SPKs and amounts, fee, budget, three masses, signature and redeem hashes, TXID, accepting hash, DAA and blue score. Check again for reorganization before re-spending. Keep pending submissions, block inclusion, hints and accepted records distinct. A timeout requires reconciliation through the [journal](../slh-wallet/web/docs/JOURNAL.md).
