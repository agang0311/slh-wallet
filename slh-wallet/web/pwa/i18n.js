import {mainnet} from '../profile.js';

// Use English until the user explicitly opts into Chinese. The preference
// is independent of the wallet, keys and network, and lasts across launches.
const key='slh-wallet-ui-language';
function language() {
  try { return localStorage.getItem(key)==='zh'?'zh':'en'; }
  catch { return 'en'; }
}
export const zh=language()==='zh';
export const locale=zh?'zh-CN':'en-US';
export const t=(english,chinese)=>zh?chinese:english;
export const label=mainnet?t('Mainnet','主网'):'TN10';
export function changeLanguage() {
  try { localStorage.setItem(key,zh?'en':'zh'); }
  catch { throw new Error('STORAGE'); }
}
