# Authenticate an SLH Wallet release

**Publisher signing and signed candidate acceptance are BLOCKED.** No independently authenticated publisher fingerprint or signed candidate has been supplied. The public GPG test vector used for tooling tests has no connection to the publisher. The v0.1.0 release provides checksums only.

This guide concerns the HTML download. Wallet users do not need a publisher key to make a payment. A publisher signs the release manifest so a downloader can check who supplied the code before trusting it with wallet secrets. The cold wallet separately signs individual TN10 transactions. Never use a wallet backup as a release signing key.

A SHA-256 comparison detects differences from the manifest you use. Anyone able to replace both the assets and the manifest can produce matching hashes. A valid detached signature authenticates the manifest against a specific public key. Establish who controls that key through a separate trusted channel. Check the intended release version and freshness separately to guard against replay of an older signed release.

## Check an unsigned candidate

Use an independently reviewed copy of `tools/release/` and Python 3.10 or newer. Work from the source repository root. Set `DIST` to a clean directory containing exactly the three HTML files, `slh-wallet-tn10.zip` and `SHA256SUMS.txt`.

```sh
DIST=evidence/supply/candidate-v012/dist
python3 -B tools/release/verify.py "$DIST" --checksums-only
(cd "$DIST" && sha256sum --strict --check SHA256SUMS.txt)
```

The outer manifest covers all four payloads. The ZIP carries its own `SHA256SUMS.txt` over every enclosed page and document. The verifier checks exact membership, canonical byte formatting, each hash, identical standalone and archived pages, and deterministic ZIP structure without extracting files. Neither manifest hashes itself. The outer manifest is the file to sign. A matching unsigned download alone cannot establish publisher identity.

## Publisher template for offline use only

The publisher retains the existing secret signing key on an offline device. Keep secret keys and passphrases out of this repository, build machines, agents, CI, command arguments and logs. No private material is needed for building or checking a download. Publish the armored **public** key and its full primary fingerprint through an independent authenticated channel. Establish key rotation and revocation procedures before release.

After review, transfer only the verified unsigned release files to a clean directory on the offline device. Compare the manifest hash against the reviewed build record through a trusted channel and run the unsigned checks again. The following commands are a manual template for the key owner. Replace the placeholder with the complete uppercase primary fingerprint without spaces. Use an approved signing subkey if appropriate. Keep the public key file outside `DIST`.

```sh
gpg --version
FPR='REPLACE_WITH_AUTHENTICATED_PRIMARY_FINGERPRINT'
gpg --armor --export "$FPR" > publisher-public.asc
gpg --fingerprint "$FPR"
sh tools/release/sign-offline.sh --sign-offline "$DIST" "$FPR"
```

The shell template checks the unsigned directory again, reports the GnuPG version and invokes `gpg --armor --detach-sign --digest-algo SHA256` on the outer manifest. The candidate builder never calls this template. Record the GnuPG version, public fingerprint, candidate version and manifest digest separately. Transfer the detached signature alongside the assets. Do not sign a changed manifest until the artifacts have been reviewed again. Signing does not authorize publication.

## Verify a signed download

Use GnuPG with `--assert-signer` support (tooling checked with 2.4.7). Obtain `publisher-public.asc` separately and set `FPR` from a trusted channel independent of the download. Put the six release files, including `SHA256SUMS.txt.asc`, in an otherwise empty `DIST`. Run before opening HTML or extracting the archive.

```sh
python3 -B tools/release/verify.py "$DIST" \
  --public-key publisher-public.asc --fingerprint "$FPR"
```

The verifier uses a temporary empty GnuPG home, disables automatic key retrieval and requires one valid signature matching the pinned primary fingerprint. GnuPG may report unknown local trust for a newly imported public key. Identity depends on authenticating the full fingerprint. Stop on any failure. Never downgrade a signed release to checksum-only verification. For final acceptance, repeat in disposable copies with a changed byte in each payload, the manifest and signature in turn. Each altered copy must fail. Preserve the original candidate unchanged.

For a separate check of GPG integration, `python3 -B tools/release/test_gpg.py` fetches only public test material from a pinned GopenPGP revision on GitHub. It checks an existing signature, a changed message and an incorrect signer. It cannot replace the publisher acceptance run.
