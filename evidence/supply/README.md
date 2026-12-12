# Supply-chain review for L-01 and M-03

All times are UTC. Review date 2026-12-12 (2026-12-13 in UTC+8). Baseline HEAD and peeled `v0.1.0` tag were `ddcbd75a68aef9519fa0681788bb233b4ea3e520`. The actions below were read-only with respect to the public repository, tag and release. No new credentials or publisher signature were created.

| Check | Status | Evidence and scope |
| --- | --- | --- |
| GitHub release and annotated tag lookup | PASS | [release.json](v0.1.0/release.json) observed at 17:25:58. Release 479649795 was published at 16:51:42, `draft=false`, `prerelease=false`. The tag was unsigned. Five assets included no detached signature. |
| Actual v0.1.0 downloads | PASS | [GET log](review.log), [download hashes](v0.1.0/download-sha256.json). All five sizes and recalculated SHA-256 values matched GitHub metadata. Both the [downloaded manifest](v0.1.0/download-SHA256SUMS.txt) and [Git copy](v0.1.0/repository-SHA256SUMS.txt) were saved before the rebuild. |
| Independent v0.1.0 rebuild | PASS | [build.log](v0.1.0/build.log) shows `git archive` inputs built in a fresh directory with npm ci, 4/4 tests passing and all three HTML files reproduced byte for byte. Linux x86_64, Node 22.23.2, npm 10.9.8, Python 3.13.5. |
| Downloaded v0.1.0 ZIP | PASS | [18/18 members](v0.1.0/zip-members.json) matched the rebuilt pages and sidecars, preserved manifest or revision files. The downloaded ZIP SHA-256 was `fd3ddd5c2d9073f64658b4844dc4bc739b5d8a35cea317acc52ec93d5b151e1d`. The historical compressed container was not independently regenerated. |
| npm advisory checks | PASS | [0.1.0 report](audit/audit.json), [0.1.0 execution](audit/audit-info.json), [0.1.1 report](audit-0.1.1/audit.json), [0.1.1 execution](audit-0.1.1/audit-info.json). Both reported 32 dependencies, zero advisories, exit 0. The non-root locked package records had identical SHA-256 `d32e7aed4f3e3998f43c23d4d1d49763829a68e86a202359917afcacf93eedb5`. |
| L-01 packer and release tools | PASS | [6/6 local tool tests](tools.log). A separate v0.1.0 copy with only `pack.mjs` and `template-slots.mjs` replaced rejected absent dependencies, a populated legacy fallback, a missing package with an installed ancestor, a linked package and a modified binary fixture. The clean locked install reproduced the three original HTML files. Expected negative cases include nonzero exits. [Template slot check](template-slots.log) recorded four zeroed and restored regions. |
| Unsigned candidate verification logic | PASS | [Tool tests](tools.log) used synthetic pages and worktree documents. They checked identical and divergent runs, changed files, altered manifests, differing embedded pages, malformed ZIP paths, changed documentation and extra bytes. The offline shell template was tested with a stub executable. |
| GPG verification logic | PASS | [GnuPG 2.4.7 log](gpg.log) shows 3/3 checks using a public GopenPGP test signature and test public key from pinned GitHub revision `dcc4859aba4cd912c7562a534912fc8fc688e04b`. The correct signature passed. A changed message and a different pinned primary fingerprint failed. No signing operation was performed. |
| Current license and release tooling | PASS | [7/7 tests](tools-moto.log), including rejection of a missing MIT license. The prior [funded candidate](candidate-tn10/build-info.json) used the same HTML without the license or latest mobile report. |
| Final working-tree candidate | PASS | [Build metadata](reviewed/build-info.json), [build 1](reviewed/build-1.log), [build 2](reviewed/build-2.log) and [consistency checks](reviewed/consistency.log). The [initial candidate](candidate/build-info.json) retains the pre-funding guides and the same HTML bytes. Each run passed all 38 tests. The three pages, deterministic ZIP and manifest matched byte for byte. Five one-bit mutations in separate copies were rejected. Run `python3 -B tools/check_candidate.py` from the source root to repeat the cross-check. |
| M-03 publisher authentication | BLOCKED | No independently authenticated publisher key or signed candidate was supplied. Follow [SIGNING.md](../../docs/SIGNING.md) offline, then verify in a clean directory and test modified copies. |

Checksums from GitHub can establish consistency with the downloaded bytes. They cannot identify an independent publisher. The older release was still a regular release at observation time. Marking it as a prerelease remains a publisher decision. The npm audit reflects advisories available at the time of query and cannot rule out undisclosed flaws, compromised code or inaccurate advisory coverage. No automatic dependency changes were applied.

## Repeat the checks

Run from the repository root with fresh output paths. The audit sends dependency metadata to the public npm registry. The historical and public signature checks use unauthenticated GitHub downloads. No project source upload is required.

```sh
python3 -B tools/release/review_v010.py evidence/supply/review-repeat > evidence/supply/review-repeat.log 2>&1
python3 -B tools/release/audit.py evidence/supply/audit-repeat
python3 -B -u tools/release/test_release.py > evidence/supply/tools-repeat.log 2>&1
python3 -B tools/release/test_gpg.py > evidence/supply/gpg-repeat.log 2>&1
```

## Final candidate handoff

```sh
OUT=evidence/supply/candidate-v011
python3 -B tools/release/candidate.py "$OUT"
python3 -B tools/release/verify.py "$OUT/dist" --checksums-only
cmp evidence/supply/audit-0.1.1/packages.json "$OUT/packages.json"
sha256sum --strict --check "$OUT/inputs.sha256"
(cd "$OUT/dist" && sha256sum --strict --check SHA256SUMS.txt)
```

A changed dependency record requires another audit. Review the input list and generated documentation before distribution. See [BUILD.md](../../docs/BUILD.md) for exact inputs and failure handling. No browser, VM, live TN10 or publication decision is implied by this evidence.
