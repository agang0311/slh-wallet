# Build and review

## Package the browser wallet

Use Node.js 22.23 or a current supported Node.js release, npm and Python 3.10 or later. Commands run from the repository root. Use a clean checkout. No Rust compiler, local node or private wallet material is needed to generate the HTML.

```sh
git clone --branch v0.1.0 --depth 1 https://github.com/agang0311/slh-wallet.git
cd slh-wallet
npm ci --prefix slh-wallet/web --ignore-scripts --no-audit --no-fund
npm run --prefix slh-wallet/web build
```

The lockfile pins build dependencies. Install them on a development machine. The packer calls `python3 -B` to generate a V2 template and two unsigned public examples. It bundles the signer as a dedicated worker, generates separate offline and online entry points and embeds the two modes in the combined page. The output directory is `slh-wallet/`. All three HTML files, their individual `.sha256` files and `SHA256SUMS.txt` are generated together.

The three small binary inputs in `wallet/fixtures/testnet-10-under1/` are a public key, digest and matching historical signature used for startup checks. They are a cryptographic example independent of the V2 draft examples. No private key, wallet file or node credentials are needed.

### Check downloads

Use an independently trusted copy of the [release manifest](../slh-wallet/SHA256SUMS.txt). In a directory containing that manifest and the downloaded HTML files, run this on Linux.

```sh
sha256sum --check SHA256SUMS.txt
```

On macOS use `shasum -a 256 -c SHA256SUMS.txt`. On Windows use `Get-FileHash -Algorithm SHA256 -Path .\slh-wallet*.html` and compare each filename and hash manually. When comparing a rebuild, preserve the trusted manifest outside the output directory first. The build writes a new one. Investigate any unexpected difference before using the page. No signed reproducible-build attestation is provided.

## Tests and manual review plan

The following is a plan for reviewers. These checks are **NOT_RUN** for this release.

```sh
npm test --prefix slh-wallet/web
```

The Node tests exercise synthetic encryption, decryption, random salt and nonce generation, wrong passwords, tampering, schema rejection and interval bounds. No real wallet backup is required. They do not execute browser code or Kaspa consensus.

For interactive review, use a disconnected disposable environment and synthetic data. Never share words or wallet files with a bug report.

1. Start the offline page, wait for the public vectors, create a test backup and save the encrypted file. Close, reopen and compare the entire address. Restore with the same backup and a different password. Confirm the same address and a different encrypted file.
2. Try an incorrect password, a changed public key and a corrupted ciphertext. Check that no signing session opens. Try a different watch address and confirm that signing is blocked.
3. Select two drafts with distinct outpoints. Independently check recipient, change, fees and IDs. Verify that each requires a separate sign action, with no second password during the active session. Check duplicate outpoint rejection.
4. Exercise one-minute idle expiry, active input, backgrounding, manual lock, cancellation, file pickers and mode switches. Verify that a paused worker cannot return a signature after expiry and that a new password unlock is required.
5. Review the standalone cold page's network restrictions and the combined page's frame messages. Confirm the hot frame never receives the encrypted wallet, password, raw key or recovery words. Check desktop and mobile separately.
6. For a separately authorized TN10 experiment, record the network, exact input, outputs, fee, budget, three mass values, transaction ID and selected-chain Full acceptance. Keep VM replay, remote acceptance and browser observations separate.

## Dependencies and attribution

- [NIST FIPS 205](https://doi.org/10.6028/NIST.FIPS.205) specifies SLH-DSA. [BIP39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki) defines the [English word list](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt) and seed derivation. [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869) and [RFC 9106](https://www.rfc-editor.org/rfc/rfc9106) describe HKDF and Argon2.
- The local Kaspa helpers draw on [rusty-kaspa v2.1.0](https://github.com/kaspanet/rusty-kaspa/tree/01b532e8b553523216471682649693af92f0fd16) and earlier address-codec references. See the [Kaspa ISC notice](../base/licenses/rusty-kaspa-ISC.txt).
- Browser dependencies include [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) 0.8.0, [noble-hashes](https://github.com/paulmillr/noble-hashes) 2.5.0, [noble-ciphers](https://github.com/paulmillr/noble-ciphers) 2.5.0 and [qr](https://github.com/paulmillr/qr) 0.7.2. Library notices are embedded in the HTML. [esbuild](https://github.com/evanw/esbuild) 0.28.2 is a packaging dependency.
- The repository ships the browser project, public build fixtures and required helpers. Independent VM harnesses and private experiment directories are outside its scope.
