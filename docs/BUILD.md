# Build and review

## Build an unsigned TN10 candidate

Run from the repository root on Linux with a trusted `PATH`, Git, Node.js 22.23.2, npm 10.9.8 and Python 3.13.5. These are the tool versions used for the historical rebuild. The scripts use the Python standard library. Installations need access to the public npm registry. Review the source, tests and lockfile before executing them. Use a disposable machine without credentials. Directory isolation does not sandbox executable project code.

Finish all source and documentation changes first. The candidate script reads the current working files, including eligible untracked files. No new commit, tag, wallet material, node, Rust compiler or signing key is required. Pick a **new** output directory on every run.

```sh
OUT=evidence/supply/candidate-v012
python3 -B tools/release/candidate.py "$OUT"
python3 -B tools/release/verify.py "$OUT/dist" --checksums-only
(cd "$OUT/dist" && sha256sum --strict --check SHA256SUMS.txt)
sha256sum --strict --check "$OUT/inputs.sha256"
python3 -B tools/check_n23.py "$OUT"
```

The input manifest records the working files used by both builds. The final check compares the generated artifacts with the 0.1.2 browser reports and offline VM records. It reports live-payment coverage separately. To reproduce a previous candidate, use its checkout, tools and evidence together.

### Inputs and isolation

`tools/release/candidate.py` filters `git ls-files -z --cached --others --exclude-standard` through an allowlist. It reads working bytes directly, skips unstaged deletions and refuses linked inputs. The snapshot includes `.gitattributes`, `.gitignore`, local helpers and notices, Python generators, the word list, three public binary fixtures, web code, tests, `v2-baseline.json`, npm manifests, release tools and selected documentation. It checks that all top-level `slh-wallet/web/*.test.mjs` are present. Extend the allowlist when introducing another build input type. Review `inputs.sha256` before distribution. Four historical public JSON files from `evidence/followup/` are included as offline test fixtures. `FIXTURES` in `candidate.py` pins their hashes. Prior outputs, dependency installations, VM projects, other evidence, arbitrary JSON and local configuration are excluded.

The script preserves any existing `slh-wallet/SHA256SUMS.txt` separately. It creates two fresh copies of one snapshot with separate temporary directories, homes and npm caches. It discards inherited npm settings and Node overrides. Each copy runs the following commands and records their output, exit codes, UTC times and tool versions.

```sh
npm ci --prefix slh-wallet/web --ignore-scripts --no-audit --no-fund
npm ls --prefix slh-wallet/web --all --json
npm test --prefix slh-wallet/web
npm run --prefix slh-wallet/web build
```

Running these commands manually in a checkout replaces its local dependencies and rewrites the HTML-only manifest under `slh-wallet/`. Preserve trusted checksums elsewhere first. The candidate script keeps build writes inside disposable copies.

The lockfile provides the versions and package integrity values checked by `npm ci`. The packer requires the local flat dependency layout and platform-specific esbuild binary. It rejects wrong versions, linked package directories, an external binary override and unexpected bundle inputs. For a missing installation, run the `npm ci` command above. A version check cannot establish the integrity of an existing `node_modules` tree. Always run the clean build for distribution.

`python3 -B` generates the public V2 template and two unsigned examples. The packer checks the template and three public fixture hashes against v0.1.0 before `fillTemplate` records the public-key slots and zeros them in place. The historical signature is a separate known-answer example. The worker, independent offline and online entry points and combined page are bundled locally. The standalone HTML files need no npm installation at runtime.

### Outputs and failure handling

| Path under `OUT` | Contents |
| --- | --- |
| `inputs.sha256` | Sorted SHA-256 values of all selected working files |
| `build-info.json` | Base HEAD, package version, input manifest fingerprint, lock and dependency fingerprints, per-build artifact hashes and completion status |
| `packages.json` | Locked package records, excluding the application entry |
| `build-1.log`, `build-2.log` | Actual commands, dependency tree, tests, build output and exit codes |
| `prior-SHA256SUMS.txt` | Previous local manifest if present, with no assumption of authenticity |
| `dist/` | `slh-wallet-cold.html`, `slh-wallet-hot.html`, `slh-wallet.html`, `slh-wallet-tn10.zip` and the outer `SHA256SUMS.txt` |

The script recomputes HTML hashes and checks each generated sidecar and HTML manifest. ZIP members use sorted names, fixed timestamps, fixed permissions and no compression. The ZIP contains the three pages, README, security guidance, changelog, user guide, notices, the required MIT `LICENSE`, Markdown files in `docs/` and `slh-wallet/web/docs/`, and an inner checksum manifest for all enclosed content. Review these documents for public distribution. Logs and source fingerprints stay outside `dist/`.

A failed command, changed input or differing payload blocks staging. Compare the two logs and per-build hashes, investigate the discrepancy and retry in a new output directory. Only a completed run creates `dist/`. The outer manifest covers every standalone page and the ZIP. See [SIGNING.md](SIGNING.md) for offline publisher signing and independent verification. A successful reproducibility check leaves publisher authentication, browser, VM and live TN10 acceptance separate.

## Dependency audit and tool checks

```sh
python3 -B tools/release/audit.py evidence/supply/audit-repeat
cmp evidence/supply/audit-repeat/packages.json "$OUT/packages.json"
python3 -B -u tools/release/test_release.py
python3 -B tools/release/test_gpg.py
```

The audit copies only the two npm manifests to a clean directory and runs `npm audit --package-lock-only --ignore-scripts --json` against the public npm registry. This discloses package metadata to the advisory service. Application source is excluded. Inspect `audit-info.json`, `audit.json` and stderr. A service failure is BLOCKED. Findings require review for applicability, including build-only and platform-specific dependencies. Zero reported advisories cannot exclude unreported vulnerabilities or malicious package contents. Never use an automatic dependency upgrade as a substitute for cryptographic review.

`test_release.py` checks the snapshot, packaging, mutations, and divergent synthetic outputs. It also builds an archived v0.1.0 copy with only the two updated packer modules and checks failure without local dependencies. `test_gpg.py` uses an existing public test signature. These checks do not run the final working-tree candidate build.

## Repeat the historical review

With `curl`, `tar`, local `v0.1.0` objects and public GitHub access, run the following once with fresh paths.

```sh
mkdir -p evidence/supply
python3 -B tools/release/review_v010.py evidence/supply/review-repeat > evidence/supply/review-repeat.log 2>&1
```

The script reads GitHub release and annotated tag metadata, hashes actual asset bytes and saves both old manifests before building `git archive ddcbd75a68aef9519fa0681788bb233b4ea3e520`. It checks the three rebuilt HTML files against downloads and verifies all 18 historical ZIP members against source and build outputs. The original ZIP container is hashed as downloaded. No historical ZIP serialization recipe is assumed. Historical evidence is summarized in [the supply review](../evidence/supply/README.md).

## Manual review plan

Use disposable synthetic backups on a disconnected test device. Check startup vectors, creation, saving, reopening and recovery with the same backup and a different password. Compare the entire V2 address. Reject incorrect passwords, changed public metadata, corrupted ciphertext and mismatched watch identities. Review each outpoint, recipient, change, fee and ID before individually approving multiple drafts. Test duplicate outpoints, idle expiry, backgrounding, cancellation, file pickers and mode changes. Check worker termination, standalone cold network restrictions and the public-only handoff on desktop and mobile separately.

For a separately authorized TN10 test, record the actual candidate hashes, network, input, outputs, fee, budget, mass values, TXID and selected-chain Full acceptance. Keep browser observations, remote acceptance and consensus VM results separate from npm test results. Never share recovery words or wallet files in reports.

## Dependencies and attribution

- [NIST FIPS 205](https://doi.org/10.6028/NIST.FIPS.205) specifies SLH-DSA. [BIP39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki) defines the [English word list](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt) and seed derivation. [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869) and [RFC 9106](https://www.rfc-editor.org/rfc/rfc9106) describe HKDF and Argon2.
- Local Kaspa helpers draw on [rusty-kaspa v2.1.0](https://github.com/kaspanet/rusty-kaspa/tree/01b532e8b553523216471682649693af92f0fd16) and earlier address-codec references. See the [Kaspa ISC notice](../base/licenses/rusty-kaspa-ISC.txt).
- Browser dependencies include [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) 0.8.0, [noble-hashes](https://github.com/paulmillr/noble-hashes) 2.5.0, [noble-ciphers](https://github.com/paulmillr/noble-ciphers) 2.5.0 and [qr](https://github.com/paulmillr/qr) 0.7.2. Library notices are embedded in the HTML. [esbuild](https://github.com/evanw/esbuild) 0.28.2 is a packaging dependency.
