import {networkConfig} from '../../base/src/networks.js';
import {check} from '../../base/src/bytes.js';
import {mobile} from './profile.js';
import {networkKey} from './domain.js';

export const chain=networkConfig(networkKey);
export function endpoint(raw) {
  if (chain.nodes.includes(raw)) return raw;
  check(mobile && typeof raw==='string' && raw.length<=512 && /^wss:\/\//i.test(raw) &&
    !/[\s\\?#@\u0000-\u001f\u007f]/u.test(raw),'CUSTOM_NODE');
  let url;
  try { url=new URL(raw); } catch { throw new Error('CUSTOM_NODE'); }
  check(url.protocol==='wss:' && /^[a-z0-9.\-[\]:]+$/i.test(url.hostname) && !url.username && !url.password && !url.search && !url.hash &&
    url.href.length<=512 && !/\/borsh\/?$/i.test(url.pathname),'CUSTOM_NODE');
  return url.href;
}
