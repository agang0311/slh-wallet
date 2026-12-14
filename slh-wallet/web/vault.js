// Worker only. File contents are untrusted. Never accept resource limits from an import.
import {argon2id} from '@noble/hashes/argon2.js';
import {xchacha20poly1305} from '@noble/ciphers/chacha.js';
import {bytesToHex as hex, hexToBytes as bytes} from '@noble/hashes/utils.js';
import {ascii,check} from '../../base/src/bytes.js';
import {passwordMin} from './domain.js';
import {PARAMETERS,readVault} from './vault-format.js';

const random = length => crypto.getRandomValues(new Uint8Array(length));
const header = f => ascii(JSON.stringify([f.format,f.network,f.contract,f.kdf,f.cipher,f.pk,f.salt,f.nonce]));
function withKey(password,file,fn) {
  let key;
  try {
    check(password instanceof Uint8Array && password.length>=passwordMin && password.length<=1024,'PASSWORD');
    key=argon2id(password,bytes(file.salt),{version:19,m:65536,t:3,p:1,dkLen:32,maxmem:67108864});
    return fn(xchacha20poly1305(key,bytes(file.nonce),header(file)));
  } finally { key?.fill(0); password.fill(0); }
}
export function encryptVault(password,material,publicKey) {
  check(material.length===48 && publicKey.length===32,'CRYPTO');
  const file={...PARAMETERS,pk:hex(publicKey),salt:hex(random(16)),nonce:hex(random(24))};
  file.ciphertext=withKey(password,file,cipher=>hex(cipher.encrypt(material)));
  return JSON.stringify(file,null,2);
}
export function decryptVault(password,text) {
  const file=readVault(text);
  return withKey(password,file,cipher=>{
    try { return {material:cipher.decrypt(bytes(file.ciphertext)),pk:file.pk}; }
    catch { throw new Error('DECRYPT'); }
  });
}
