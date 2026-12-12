# Encrypted wallet format

The browser stores no wallet in localStorage or IndexedDB. The user saves a portable JSON file. It contains enough encrypted material to recreate the TN10 signing key. Treat every copy as sensitive. The 24 words cannot be displayed from this file.

## Recovery derivation

1. Generate 32 bytes from `crypto.getRandomValues`. Append the first byte of SHA-256 of the entropy. Map the 24 consecutive 11-bit values to the BIP39 English word list. On recovery check the count, vocabulary and checksum. The all-zero public example is disabled.
2. Normalize the recovery words with NFKD and join with single ASCII spaces. Encode as UTF-8. Use BIP39 PBKDF2-HMAC-SHA512 with 2,048 iterations, salt `mnemonic` followed by the NFKD optional BIP39 passphrase, and a 64-byte output.
3. Apply HKDF-SHA256 with salt `kaspa/slh-wallet/v1`, info `FIPS205/keygen/testnet-10` and length 48. The derivation label remains `v1` for compatibility. The payment contract separately uses `v2`.
4. Split the 48 bytes into `SK.seed`, `SK.prf` and `PK.seed` of 16 bytes each. SLH-DSA-SHA2-128s key generation computes the Merkle root. Its public key is `PK.seed || PK.root`. The V2 script and network determine the receiving address.

The wallet password is a separate input to file encryption. Changing it by restoring the same backup preserves the address. A different BIP39 passphrase changes the key itself.

## File schema

A UTF-8 JSON object up to 4,096 bytes. The reader rejects duplicate keys, unexpected fields and unknown formats. All values are strings. Binary values use lowercase hexadecimal without a prefix.

| Key | Required value or length |
| --- | --- |
| `format` | `slh-wallet/1` |
| `network` | `testnet-10` |
| `contract` | `slh-pay-v2` |
| `kdf` | `argon2id-v19-m65536-t3-p1` |
| `cipher` | `xchacha20-poly1305` |
| `pk` | 32-byte public key |
| `salt` | 16 fresh random bytes |
| `nonce` | 24 fresh random bytes |
| `ciphertext` | 48 bytes of encrypted key-generation input followed by a 16-byte authentication tag |

The UI requires at least 12 Unicode code points, a non-whitespace character and at most 1,024 UTF-8 bytes. Passwords are encoded exactly as entered, without Unicode normalization, case folding or trimming. Use a strong password even when a short one meets the length rule.

Derive 32 bytes with Argon2id version 19, memory 65,536 KiB, three iterations and one lane. These limits are fixed in code. Decode the salt and nonce from hex before use. Encrypt the 48-byte input with XChaCha20-Poly1305. Associated data is the UTF-8 encoding of the compact JSON array below, using the string values directly and no formatting whitespace.

```js
JSON.stringify([f.format, f.network, f.contract, f.kdf, f.cipher, f.pk, f.salt, f.nonce])
```

The address shown before unlock is derived from unauthenticated public metadata. After authentication, the worker runs key generation again, checks the entire public key and checks any selected watch identity. A wrong password and failed authentication produce the same error. A valid file can still be the wrong wallet. Always compare the final address.

## Unlocked worker

Each successful setup or unlock creates a dedicated worker session. A fresh non-extractable AES-256-GCM key wraps the 64-byte secret key in RAM, using a 12-byte random IV and the public key as associated data. Where SubtleCrypto is unavailable on a permitted Android local URI, the worker uses a random 32-byte XChaCha20-Poly1305 key and 24-byte nonce in memory. The fallback key is a JavaScript byte array. File encryption stays the same in both cases.

Each sign request contains a payment intent, expected public key, message digest and transaction ID. The worker recalculates the transaction, unwraps the signing key, signs and verifies. The page receives only the signature and digest from this operation. There is no arbitrary-message signing or plaintext key export API.

The worker and the UI maintain deadlines against wall time and a monotonic clock. Trusted user input extends the session while the UI is available. Switching modes terminates the worker. The combined shell holds the encrypted file in memory across a mode switch and hands it back only to the offline frame. No password, words or plaintext key are part of the handoff. See [security limitations](../SECURITY.md).

Source files include [vault-format.js](../slh-wallet/web/vault-format.js), [vault.js](../slh-wallet/web/vault.js), [signer.js](../slh-wallet/web/signer.js) and [app.js](../slh-wallet/web/app.js).
