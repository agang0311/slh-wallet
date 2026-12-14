// File parsing is shared with the offline UI. Never import this module in the hot page.
import {check} from '../../base/src/bytes.js';
import {readPublic} from './public-json.js';

import {mobile} from './profile.js';
import {network} from './domain.js';
export const PARAMETERS = Object.freeze({format:'slh-wallet/1',network,contract:'slh-pay-v2',
  kdf:'argon2id-v19-m65536-t3-p1',cipher:'xchacha20-poly1305'});
export function readVault(text) {
  check(typeof text==='string' && text.length<=4096,'FILE');
  let file;
  try { file=readPublic(text); } catch { throw new Error('FILE'); }
  check(file && Object.keys(file).sort().join(' ')==='cipher ciphertext contract format kdf network nonce pk salt','FILE');
  check(file.network===network,mobile?'VAULT_NETWORK':'FILE');
  for (const [key,value] of Object.entries(PARAMETERS)) check(file[key]===value,'FILE');
  for (const [key,len] of [['pk',64],['salt',32],['nonce',48],['ciphertext',128]]) {
    check(typeof file[key]==='string' && file[key].length===len && /^[a-f0-9]+$/.test(file[key]),'FILE');
  }
  return file;
}
export function timeoutMs(minutes) {
  check(Number.isInteger(minutes) && minutes>=1 && minutes<=60,'TIMEOUT');
  return minutes*60000;
}
