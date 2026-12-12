# Live TN10 acceptance of SLH Wallet 0.1.1

On 2026-12-12 UTC, a disposable wallet received 1 TKAS, paid 0.30 TKAS with change and spent that change using Max. Both payments passed the populated rusty-kaspa v2.1.0 TxScriptEngine before broadcast. Three node endpoints subsequently agreed on all three selected-chain Full records. This is a point-in-time test of the two standalone HTML files. It does not establish finality, independent ownership of the endpoints, production safety, mobile support or physical isolation.

## Build and process

The live test used a working tree based on `ddcbd75a68aef9519fa0681788bb233b4ea3e520`. In the source evidence, `supply/candidate/inputs.sha256` identifies the initial build. `supply/candidate-tn10/inputs.sha256` identifies the build with the live report. `supply/candidate-moto/inputs.sha256` identifies the subsequent package with the MIT license and Android Chrome results. `supply/reviewed/inputs.sha256` identifies the source handoff. All three HTML files must match across builds. Verify the exact live files by SHA-256.

| Page | SHA-256 |
| --- | --- |
| Cold | `3c4d5eae29196704a7e0f03872c44add455038be3b7601fe6fff2f5b31abc953` |
| Hot | `f6c6b16173287d25a0574e558997502b3e7d7fd562f77efda25b9a31a6e06e0f` |

`tools/acceptance/local.mjs` created, saved, closed and reopened the disposable vault. The tester funded the public address `kaspatest:pq6e7hslzw9shn3dvl5mfh9uvf054mr3zejy2cez6tnkm9zgdq0ay9v54g5fr`. **Do not fund it again.** `tools/acceptance/live.mjs` drove live hot drafting, separate cold approval, exact VM checks, hot reconstruction and one submission per explicitly selected TXID. Both payments returned to the tester's funding script at `kaspatest:qzf372g3n7lfyscmemmkclu2487m6xctjc3uhslmc55dcdxrr556v963skl4p`. The node's normal estimate was 100 sompi per gram. Both payments used the default fee of 0.20 TKAS. No fee escalation, retry of a submission, mainnet access or use of a personal wallet was required.

## Transactions

Amounts are TKAS. The tester's external funding transaction is separate from the two candidate payments. Its change belongs to the tester. Output indexes start at zero.

| Step | TXID | Spent outpoint | Input | Output 0 | Change at 1 | Fee |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Funding | `07ad3f50b5ca9b5e62b520a271b0c8d705f3bded710e02325a361052049cd836` | `914ea53a61c57950201bc4dddfc8935a496ca3011b861ebaa4648d9dd4ba3e59:2` | 2 | 1 | 0.984847 | 0.015153 |
| Payment | `9ff251faf0db635a4b9e00d2a6616769df213cf52ea136cad80bef32641beb58` | Funding, index 0 | 1 | 0.30 | 0.50 | 0.20 |
| Max | `553c4195f7effba541b74e3d520f110f584338de0f8c666bc4affa0d6577aa98` | Payment, index 1 | 0.50 | 0.30 | None | 0.20 |

| Step | Compute | Storage | Transient | VM units | Committed CBU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Funding | 2,049 | 15,153 | 1,276 | Outside candidate test | — |
| Payment | 130,606 | 43,333 | 359,504 | 1,593,604 | 400 |
| Max | 130,183 | 13,333 | 359,292 | 1,656,615 | 400 |

Compute mass and committed storage were checked against the node records. Transient mass comes from local estimation. Both 89,623-byte witnesses reveal the same V2 redeem script with SHA-256 `4ac12d70699f723a89ccef95443d6ede24293d5810c0b0f92b92c21e0ff333b8`. Each payment used a distinct signature over a distinct digest.

| Step | Selected-chain accepting block | DAA | Blue score |
| --- | --- | ---: | ---: |
| Funding | `52171826f0cc3d21ffb46e0c7cab4af391f3e0a005135807039719426576f5c3` | 647636816 | 635964267 |
| Payment | `ec86e5a352c2310ba72eaeb74c259a90183fa2728841f42963a11db53e4e723b` | 647637969 | 635965420 |
| Max | `bf6c406580e920dcfc67cbdfa3675ab7d988d527bf10ca0d2011f647db1b6329` | 647638631 | 635966082 |

## Evidence and reproduction

`evidence/followup/` in the source workspace contains public records. The `spend-*-review.json` files include preflight, ordered output scripts, fees, hashes and VM results. The `submitted` records show a single submission each. Only the selected-chain Full responses support the `accepted` records. The first payment was observed on vector and electron, the second on vector and quark. The first attempt to collect additional records was incomplete. Read-only retries handled moving chain snapshots. `repeat.json` and `repeat-*.json` capture the successful subsequent checks against `vector-10.kaspa.green`, `quark-10.kaspa.red` and `electron-10.kaspa.stream`, all reporting testnet-10 and v2.1.0. All three reported zero UTXOs for the disposable address at 18:17:29–34 UTC. Retained Full excerpts include each query, accepting header and matching transaction. Other users' transactions were omitted.

After [building the pages](BUILD.md) and completing [VM setup](VM.md), run `python3 -B tools/acceptance/replay.py` from the source root with the evidence available. It rechecks the four initial node observations, rebuilds the V2 script and message, verifies the signature in Python and OpenSSL and runs the populated VM. See `evidence/followup/replay.jsonl`. No secret or network is needed for this replay. It verifies the saved transaction data. Rechecking current chain membership requires a node retaining the relevant history. For a separate read-only observation, run `node tools/acceptance/recheck.mjs fresh` with an unused lowercase output prefix. Historical data availability and node state can change.
