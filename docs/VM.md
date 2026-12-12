# V2 offline VM validation

H-02 and M-02 **PASS** for the testnet-10 V2 generator at wallet base `ddcbd75a68aef9519fa0681788bb233b4ea3e520` and the source files identified in [environment.log](../evidence/vm/environment.log). Retain **400 CBU**. No wallet protocol bytes changed. This test covers populated local transactions. Live UTXO membership, node policy, current network activation and selected-chain acceptance require separate TN10 evidence.

## Reproduce

Use Linux with `/proc/self/fd` and `memfd_create`, Python 3.13.5, OpenSSL 3.5.10 with SLH-DSA-SHA2-128s, Rust/Cargo 1.93.1 and Node 22.23.2. Install the locked local web packages as in [BUILD.md](BUILD.md) before the offline run. The cross-check uses the project's local esbuild and `@noble/post-quantum` 0.8.0. Use a trusted Cargo home prepopulated for `vm/Cargo.lock` (a separate connected preparation machine can run `cargo fetch --locked --manifest-path vm/Cargo.toml`). The audit used only an existing offline mirror. If `CARGO_HOME` is unset, `build.sh` copies the audit mirror from `${XDG_CACHE_HOME:-$HOME/.cache}/slh-wallet-vm-v2.1.0/cargo` into the ignored build directory when available. Otherwise normal Cargo home selection applies. The build runs with `--locked --offline`.

Run from the repository root. Redirect into a fresh local directory to preserve the committed observations.

```sh
set -eu
cd vm
./build.sh
python3 -B verify_logs.py
mkdir -p .build/run
python3 -B bound.py > .build/run/bounds.jsonl
python3 -B test_vm.py > .build/run/tests.jsonl
python3 -B sample.py > .build/run/samples.jsonl
python3 -B sample.py > .build/run/recheck.jsonl
```

`verify_logs.py` independently recomputes the saved ranks, compares all individual samples to the static bounds, and checks case and failure counts in `evidence/vm`. A fresh run has different ephemeral keys, messages, measurements and budget thresholds. Python uses OpenSSL `genpkey` and `pkeyutl -rawin` in pure mode with empty context. Keys and signatures travel in memory through pipes or anonymous file descriptors. Do not enable shell tracing of private data or archive `.build`. No node, real wallet, persistent signing fixtures or network access are needed.

### Check an exported transaction

Use the **signed** browser DTO containing previous output `amount` and version-prefixed `spk`. The RPC export alone lacks that context. Compare these fields against a trusted independent UTXO snapshot before relying on the result. For automation pipe the unmodified bytes into `vm/vm-probe check -` or pass a path to `vm/vm-probe check signed.json`. Run `vm/build.sh` first when the caller has a short timeout. The wrapper builds offline on first use if necessary. Rebuild explicitly after changing Rust sources.

The JSON result includes `txId`, `vmOk`, `inputs[0].usedUnits`, `committedUnits`, `coveringBudget`, `signatureScriptBytes` and `mass.{compute,storage,transient,normalized}`. `ok` combines successful covenant context, script execution, matching storage mass and block dimension limits. Supply optional top-level `storageMass` as a decimal string to check a specific commitment. The default inserts the recalculated value as in mempool preparation. Exit 0 means these checks passed, 1 is rejection, 2 is a fixture or command error. A covenant context error returns `stage="covenants"` with no VM inputs. The probe is a test runner for trusted local fixtures. It does not enforce wallet identity, canonical V2 encoding, transaction isolation, sequence locks, maturity, fee policy or complete block validation. Never treat `ok` alone as authority to broadcast.

## H-02 execution and differential checks

[Cargo.lock](../vm/Cargo.lock) pins rusty-kaspa v2.1.0 at [01b532e8b553523216471682649693af92f0fd16](https://github.com/kaspanet/rusty-kaspa/tree/01b532e8b553523216471682649693af92f0fd16). The cache checkout matched that hash with a clean tracked diff. See [build.log](../evidence/vm/build.log). Use post-Toccata semantics. `TESTNET_PARAMS` selects suffix 10 and lists Crescendo activation DAA 88,657,000. This revision exposes no Toccata switch on `EngineFlags`. It sets only `sigop_script_units = Gram(1000).into()` (100,000 units). The probe uses populated UTXOs, `CovenantsContext::from_tx`, the signature cache and reused values, with no sequence commitment accessor. V2 does not use such an accessor. It runs `TxScriptEngine::from_transaction_input_with_script_units_limit` with each input's `allowed_script_units()` and calls `execute()` through final CleanStack. This follows `consensus/src/processes/transaction_validator/tx_validation_in_utxo_context.rs`. The probe refuses unknown funding script versions because the VM can accept those without execution.

[tests.jsonl](../evidence/vm/tests.jsonl) has 144 passing cases. The 90 VM cases comprise 66 complete V2 transactions (23 script successes and 43 script rejections), eight public-vector P2SH cases and 16 separate P2SH boundary scripts. Two invalid covenant contexts fail before execution, seven malformed fixtures fail at the adapter and 45 comparisons check independent results. A case passes only when the observed outcome matches the expected one.

- `binding.prefix('testnet-10') + scriptgen.verifier(pk)` builds the 81,759-byte redeem script. The P2SH funding script hashes that exact bytecode with BLAKE2b-256. A canonical witness pushes the 7,856-byte signature via PUSHDATA2 and the script via PUSHDATA4, totaling 89,623 bytes. The VM computes the message from the populated transaction. No externally supplied message is pushed on the V2 path.
- The historical key, signature and digest have pinned SHA-256 values. This standalone vector uses `scriptgen.verifier` with the historical message. A valid vector, five signature flips, a public-key flip and a message flip agree across OpenSSL, Python FIPS 205 verification, noble, JS root reconstruction and the VM. The historical vector never stands in for a V2 payment.
- Six fresh OpenSSL transactions reuse two keys, span one and two outputs, indices 0, 127, 128, 2³¹−1, 2³¹ and 2³²−1, and sequences through 2⁶⁴−1. A seventh transaction comes from native noble key generation, signing and the wallet's `exportSigned()`. Python checks the digest, full witness and address derivation. `cross.mjs` bundles the current wallet modules in memory, derives the public template slots using the packer algorithm, and compares every byte of each replaced script, SPK, address, digest, transaction ID and all three masses. It checks both signed and RPC forms with `identify` and `inspect`. JS reconstruction shares the Python algorithm's lineage. OpenSSL and noble supply independent implementations.
- Unchanged signatures face recipient and change SPK/version and amount changes, swaps, outpoint, actual UTXO, sequence, version, lock, gas, lane, payload, input/output counts, valid genesis covenants on either output, changes in R, FORS leaf and path, WOTS+, XMSS authentication, wrong key/message, signature length, wrong redeem bytecode and witness stack mutations. Valid genesis IDs are recomputed from the outpoint and output so the binding checks actually run. `VerifyError` can occur before SLH verification. A wrong P2SH hash can return `EvalFalse` before redeem execution. The gas and future-version tests directly exercise VM defenses even though node isolation would reject them first (`TxHasGas`, `UnknownTxVersion`). The v0 control uses a legacy sigop count. Additional micro scripts check index bounds, signed magnitude, negative and padded zero, NUM2BIN overflow, 244 versus 245 combined stack items, altstack clearing and underflow.
- A wider PUSHDATA4 signature push succeeds in the VM and adds two serialized bytes. Changing CBU changes compute mass by 100 per unit. A 65,535 CBU commitment passes script execution but exceeds block compute mass. A storage commitment off by one leaves the signature valid. The probe checks the `MassCalculator` result against the commitment separately, mirroring `check_mass_commitment` (`WrongMass`). Mempool processing can set this field before checking scripts. The JS wallet rejects changed budget, RPC storage, wider push and same-length corrupted header. The harness reports VM outcomes even for transactions whose mass prevents inclusion.

## M-02 upper bound

The following source paths refer to the pinned revision. `consensus/core/src/mass/units.rs` defines 100 script units per gram, 100 grams per CBU and 9,999 free units per input. `consensus/core/src/tx.rs` adds that allowance. For consumption `U` the smallest covering CBU is `ceil(max(0,U−9999)/10000) = floor(U/10000)`. At 400 CBU a single input receives **4,009,999** units.

[bound.py](../vm/bound.py) parses the actual generated witness, funding script, binding and verifier. It pins the public V2 redeem SHA-256 to `6bf17800b20e0819629d33c2c2921893e755b42291cf4c25d581d3e5aae9bffa`. All key-dependent literals are fixed-width 16, 18 or 64-byte data. Substituting the seed and root cannot change instruction boundaries, widths or control structure. The bound covers successful canonical V2 spends on this revision, including a recipient script of up to 10,000 bytes plus two version bytes. Change is equal to the 37-byte versioned input SPK. The proof concerns the execution budget. Validity of the transaction and its mass are separate requirements.

1. `crypto/txscript/src/lib.rs` charges an initial 100 units per input locking-script byte beyond 35. This P2SH script is exactly 35 bytes. Stack save/restore has no meter debit. The witness uses literal pushes. `runtime_resource_meter.rs`, `data_stack.rs` and `opcodes/mod.rs` charge one unit per newly metered byte. The analysis additionally counts **all** literal pushes and bounds introspection even when unmetered. Moves, SWAP, drops, checks without results and control flow need no push charge. No sigop or ZK instruction occurs. Unknown instructions fail the calculation.
2. For every stack slot the interpreter maintains an upper byte length and, where required, a literal index or width. DUP/OVER/PICK add the source width, CAT the sum, SUBSTR the fixed end minus start, NUM2BIN its requested width. Numeric results use at most eight bytes and booleans at most one. Output count in a valid spend is exactly one byte. SHA-256 costs input length and BLAKE2b twice input length, plus 32 for each pushed hash. The P2SH hash alone costs `2 × 81759 = 163518`. The saved pre-P2SH stack is restored and the script popped before binding. Each transfer preserves a length upper bound by induction.
3. Evaluate both output counts. The length guard must succeed. Every `14 × 12 + 7 × 9 = 231` authentication path choice swaps two 16-byte nodes or leaves them in place. Each WOTS+ digit is in 0…15, including all three checksum digits. Allow **all** `7 × 35 × 15 = 3675` step bodies, ignoring correlations between checksum and message. A step copies an 85-byte prefix, concatenates 86 then 102 bytes, hashes 102 bytes, pushes 32 and slices 16. Its output has the same width as the previous 16-byte value. The interpreter also counts comparisons, picks, constants and other surrounding operations. It checks that every optional inner arm preserves both stacks' abstract state. Thus skipping any such arm cannot increase the sum or later charges. The outer invalid-length arm cannot authorize a spend.
4. The parser checks 3,907 verifier conditionals, a peak combined depth of 126 (limit 244) and a largest element of 81,759 bytes. Even counting every parsed instruction across the scripts gives 74,683, below the per-script million-op limit. Both shapes finish with a single boolean. These are static checks separate from actual `execute()` results.

[Recomputed totals](../evidence/vm/bounds.jsonl) in script units follow. The JSON also breaks costs down by operation category.

| Outputs | Witness overcharge | P2SH | Binding | Verifier | Upper bound | Covering CBU | Remaining units at 400 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 89,615 | 163,583 | 21,492 | 2,314,296 | 2,588,986 | 258 | 1,421,013 |
| 2 | 89,615 | 163,583 | 22,132 | 2,314,296 | **2,589,626** | **258** | **1,420,373** |

### Measurements and mass

Each of [samples.jsonl](../evidence/vm/samples.jsonl) and [recheck.jsonl](../evidence/vm/recheck.jsonl) used four fresh random OpenSSL keys, 250 messages per key, 500 payments of each shape and five workers. Each run checked 1,000 unique signature SHA-256 values in memory. Input `n` uses `SHA256("synthetic utxo " + decimal(n))`, index `n`, amount `90000000+n` sompi, fee 20,000,000 and optional change 30,000,000. Every signature passed OpenSSL, Python and a 400 CBU populated VM execution. The second run added a per-sample static cap assertion and used the final Rust adapter with legacy controls. Both logs pass the retrospective cap check. Nearest ranks are one-based 500, 900, 950 and 990. [Summary](../evidence/vm/summary.jsonl) includes covering CBU statistics.

| Run | Pass | Min units | p50 | p90 | p95 | p99 | Max | Max covering CBU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Initial | 1000/1000 | 1,548,625 | 1,650,206 | 1,694,735 | 1,701,840 | 1,720,915 | 1,764,670 | 176 |
| Recheck | 1000/1000 | 1,555,447 | 1,650,284 | 1,701,013 | 1,708,087 | 1,739,286 | 1,778,005 | 177 |

In the recorded boundary test, a 1,650,765-unit transaction passed at 165 CBU and failed at 164 with `ExceededCommittedScriptUnits`. The zero-budget control failed during P2SH hashing. An unsuccessful charge is absent from the meter's consumed value and included in the attempted total in the error.

`consensus/core/src/mass/mod.rs` and `config/params.rs` price the declared budget. For the 89,823-byte single P2PK output example, compute mass is `89823 + 36 × 10 + 400 × 100 = 130183`, transient mass is `4 × 89823 = 359292`. Testnet limits are 500,000 compute, 1,000,000 transient and 500,000 storage. Storage with unit pluralities and one input is `max(0, sum(floor(10^12/output)) − floor(10^12/input))`. The real calculator gives 500,001, 500,000, 500,000 at the three adjacent values centered on 21,832,160 sompi for a 20,000,000 fee and on 19,780,953 for a 17,964,600 fee. All six signatures verify. Only the lower neighbor of each triplet exceeds storage capacity. These local shapes do not establish a universal minimum balance.
