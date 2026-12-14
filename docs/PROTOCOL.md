# V2 transaction design

The wallet builds one fixed P2SH address from an SLH-DSA-SHA2-128s public key. Its spend condition runs inside Kaspa Script without a new opcode, third-party signer or external proof system. The design targets the capabilities used in the [historical TN10 observations](https://github.com/agang0311/slh-wallet/blob/v0.1.2/docs/TN10.md). Network activation and relay policies must be evaluated separately on each network.

## Lock and witness

`binding.prefix(network) || scriptgen.verifier(pk)` is the redeem script. The network is `mainnet` or `testnet-10`, matching the HKDF info string `FIPS205/keygen/<network>`. Its BLAKE2b-256 digest is the 32-byte P2SH payload. The locking script bytes are `aa 20 <digest> 87`, with version 0. The corresponding address uses the `kaspa` or `kaspatest` prefix and address version 8.

The canonical browser witness is `PUSHDATA2(signature) || PUSHDATA4(redeemScript)`. For mainnet this is 3 + 7,856 + 5 + 81,756 = **89,620 bytes**. The TN10 redeem script is three bytes longer and the witness totals **89,623 bytes**. The verifier implements pure SLH-DSA with an empty context. It reconstructs the FORS roots and seven XMSS layers including the WOTS+ chains and authentication paths. The 32-byte public key contains a 16-byte public seed and 16-byte root. The wallet does not maintain a one-time signing counter.

## Authorized payment

The Script prefix constrains a native version 1 transaction with one input, one or two outputs, zero lock time and gas, empty payload and no output covenant. The optional second output must reuse the spent locking script. The browser further requires a supported recipient distinct from the sender, positive amounts and an explicit positive fee within its policy.

`||` means byte concatenation. `u64le` is an unsigned eight-byte little-endian integer. `spk` includes the two-byte big-endian script version followed by the locking script. The `index` range is uint32 and its message encoding is eight bytes. The transaction ID is the 32 bytes decoded from the previous outpoint's hex string.

```text
message = SHA256(
    ASCII("Kaspa/SLH-DSA-SHA2-128s/pay/v2") || 00 || ASCII(network) || 00
    || previousTxId || u64le(index) || u64le(sequence)
    || u64le(inputSompi) || SHA256(inputSpk)
    || uint8(numberOfOutputs)
    || for each output in order (u64le(outputSompi) || SHA256(outputSpk))
)
```

Each `00` above is a single zero byte. The 32-byte result is the message supplied to pure SLH-DSA. The fee is implicit in the input minus all outputs. Changing the recipient, amount, change, output order, input outpoint or sequence changes the message or violates a shape check. Input amounts in an offline draft remain claims until checked against the live UTXO. The domain string separates this format from other wallet protocols. It cannot query network identity inside Script.

### What is outside the message

Signature script bytes, compute budget and storage mass are outside this payment digest. The page normalizes drafts to 400 CBU and checks the canonical signed transaction against a reconstruction before broadcast. The transaction ID alone cannot authenticate a witness. The online client separately verifies the signature and compares the complete signed representation. A modified third-party client is not constrained by UI policy.

## Cost and policy

All money is represented as integer sompi or exact decimal strings. One KAS or TKAS equals 100,000,000 sompi. The desktop default fee is 20,000,000 sompi. Mobile calculates fees at review time from the node rate and modeled ordering mass, subject to the relay floor. All four products cap fees at 25,000,000 sompi. A spent UTXO is never automatically combined with another. The maximum payment for the selected input deducts the fee and omits change.

The local reference model tracks compute, storage and transient mass separately. It uses post-Toccata v2.1.0 limits of 500,000, 500,000 and 1,000,000 respectively. The default relay quote uses the larger of compute and half the transient mass rounded up, with 100,000 sompi per 1,000 mass units. Storage can independently exceed a limit. A quote does not predict congestion, node policy or consensus acceptance.

## Spendability and fees in the historical TN10 example

`slh-wallet/web/policy.js` derives a single-output P2PK Max quote from the actual template and `quoteMass`. The witness length is 89,623 bytes and estimated transaction size is 89,823 bytes. For a fee `f` and input `x > f`, both with unit plurality, storage is `max(0, floor(10^12/(x-f)) - floor(10^12/x))`. The calculator searches integer sompi for the first input that fits the storage limit and checks fees against the relay estimate and wallet cap.

| Fee in sompi | First modeled P2PK Max input | Payment in sompi |
| ---: | ---: | ---: |
| 17,964,600 | 19,780,953 | 1,816,353 |
| 20,000,000 | 21,832,160 | 1,832,160 |

The UI counts input value before fees. It evaluates any nonzero change as a new P2PK Max input at the current fee. The current transaction still has to pass its own exact mass and relay checks. Another destination type, another fee, node policy or later congestion can change the result. Neither table row is a universal consensus minimum. This guard applies to imported drafts and local construction. It cannot prevent another sender from creating a small output.

The normal bucket in `getFeeEstimate` is in sompi per gram. The hot page rounds the product of the quoted decimal rate and ordering mass up to whole sompi and applies the local relay floor. The quote never changes the transaction automatically. The 25,000,000 sompi cap is local wallet policy. The [V2 VM analysis](https://github.com/agang0311/slh-wallet/blob/v0.1.2/docs/VM.md) separates declared budget from measured consumption and mass.

V2 requires exactly one input. Consolidation and third-party fee sponsorship would need a separate design, authorization model, security review and migration path. A later V3 contract cannot rewrite a V2 lock. Moving existing outputs would still require a valid V2 spend for each. There is no guarantee that small existing outputs will be recoverable.

## Implementations

- [binding.py](../slh-wallet/binding.py) and [scriptgen.py](../slh-wallet/scriptgen.py) generate the prefix and verifier. The packer embeds the public template and replaces the public seed and root literals for each wallet.
- [payment.js](../slh-wallet/web/payment.js) implements the message and payment policy. [reconstruct.js](../slh-wallet/web/reconstruct.js) rebuilds the public root independently of the signing library.
- [inspect.js](../slh-wallet/web/inspect.js) reconstructs signed inputs from node data. [network.js](../slh-wallet/web/network.js) and [acceptance.js](../base/src/acceptance.js) distinguish pending transactions, index hints and node Full acceptance.
- [mass.js](../base/src/mass.js) implements the local model. The HTML pages do not contain a full consensus engine.
