# SLH Wallet v0.1.2 · Experimental unsigned TN10 release

See the [0.1.2 validation report](../docs/VALIDATION.md), [0.1.2 live TN10 acceptance](../docs/TN10-0.1.2.md) and [N2/N3 evidence](n23/). The [build records](n23/build/) reference the same final Cold, Hot and Combined bytes as the scoped browser, Moto X40 and Spend 2 Advanced broadcast tests. The transactions in `followup/` belong to the historical v0.1.1 release.

## Historical v0.1.1 evidence

This source update is unsigned. The baseline was `ddcbd75a68aef9519fa0681788bb233b4ea3e520` (v0.1.0). The repository contains the source, [MIT License](../LICENSE), public records and expected artifact hashes. Generated HTML, ZIP files and local source archives stay outside Git. Use the [build instructions](../docs/BUILD.md) to reproduce the candidate.

| Record | Observation |
| --- | --- |
| [Remediation](../docs/AUDIT-REMEDIATION.md) and [validation](../docs/VALIDATION-0.1.1.md) | H-01, H-02, M-01, M-02, M-04, M-05, L-01, L-02 and V-01 passed within the described scopes. M-03 remains blocked. |
| [Build inputs](supply/reviewed/inputs.sha256) | SHA-256 `6cbee64a7d9b4f8f5e8cf2577e0f500ddae0f6d5319183bbf6906bd887f77bd9` |
| [Build results](supply/reviewed/build-info.json) | Two independent builds, 38/38 tests each. ZIP SHA-256 `953f2ab280a201598aaca3386b3d970174ab39dd9d6469786ca35bff61d78d20`. |
| [Consistency and mutations](supply/reviewed/consistency.log) | Both builds, MIT license, third-party notices and HTML observations matched. All five one-bit corruptions failed verification. [Outer manifest](supply/reviewed/SHA256SUMS.txt) SHA-256 `25ec27d96d0445739f270611ecf384df0b0fb8cfc7d67b0597f2d424c6be5209`. |
| [Desktop on staged files](local/candidate-desktop.json) | 31/31 on Chromium 156. No network submissions. |
| [VM on those two browser exports](vm/candidate-exports.jsonl) | One synthetic identity, two independent inputs. Two outputs used 1,669,976 units and mass 130606 / 43333 / 359504. One output used 1,644,022 units and mass 130183 / 10390 / 359292. Order is compute / storage / transient. |
| [VM suite](vm/rerun.jsonl) and [sample summaries](vm/summary.jsonl) | 144/144 repeated, plus two 1,000-signature runs. Static upper bound 2,589,626 at 400 CBU. |
| [Android subset](local/android-file.json), [content](local/android-content.json), [download](local/android-download.json) | Same HTML hashes. 18 file-based checks passed. Media URI and native download tests failed in ZUI Chromium 97. |
| [Moto Chrome installation](moto/chrome-apk.json), [file cycle](moto/native.json), [signing](moto/sign-extended.json), [modes](moto/modes.json) | Chrome 158, Android 13. PASS 9 + 19 + 11 checks. Real system download and picker. In-memory signing fixtures, simulated timeout and hot RPC. The [initial picker attempt](moto/recent-attempt.json) stopped at Recents. The repeat selected Downloads. |
| [Same-device comparison](followup/android-compare.json) and [native tap](followup/native-second.json) | Android 13, ZUI Chromium 97. The 0.1.1 cold page reached startup on `file:`. The handler ran without a matching download in the checked paths. The first automation attempt stopped before tapping. Other browser versions may differ. |
| [Read-only fixture](local/candidate-tn10-read.json) | Three live endpoints, synthetic address. |
| [Funded TN10 run](../docs/TN10-CANDIDATE.md), [three-node recheck](followup/repeat.json), [offline replay](followup/replay.jsonl) | PASS. One external funding transaction and two candidate spends. Initial follow-up collection in `recheck.json` was incomplete. The subsequent read-only collection in `repeat.json` covered all nine records. No spend was resubmitted. |

`supply/candidate/`, `supply/candidate-tn10/` and `supply/candidate-moto/` contain earlier build records. All use the same three HTML files. `supply/reviewed/` covers the final documentation and package. `changed-files.txt` lists source changes relative to the base commit.

From the v0.1.1 checkout at `2f6c0ba9db6e8e14975b32ac98d4e9c9b98e4c94`, `sha256sum --strict --check evidence/FILES.sha256` checks the tracked evidence. After the documented build, `python3 -B tools/check_candidate.py` compares the working inputs, both staged builds and the public records. Neither command authenticates the publisher.
