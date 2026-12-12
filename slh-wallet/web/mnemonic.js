// Run the same BIP39 checks before clearing the editor and again inside the signer.
import {sha256} from '@noble/hashes/sha2.js';
import {ascii,check} from '../../base/src/bytes.js';
import {words} from 'wallet:words';

export function mnemonic(text, allowPublic=false) {
  const list = text.normalize('NFKD').trim().split(/\s+/u);
  check(list.length === 24,'WORDS');
  const raw = new Uint8Array(33);
  try {
    let count=0, acc=0, cursor=0;
    for (const [index,word] of list.entries()) {
      const idx = words.indexOf(word);
      if (idx < 0) {
        const error = new Error('WORDS');
        error.position = index+1;
        throw error;
      }
      acc = (acc<<11) | idx; count += 11;
      while (count >= 8) { count -= 8; raw[cursor++] = (acc>>count)&255; }
    }
    check(raw[32] === sha256(raw.subarray(0,32))[0], 'CHECKSUM');
    check(allowPublic || raw.subarray(0,32).some(Boolean),'PUBLIC');
    return ascii(list.join(' '));
  } finally { raw.fill(0); }
}
