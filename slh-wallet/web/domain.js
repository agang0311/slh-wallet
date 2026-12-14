import {mainnet,mobile} from './profile.js';
export const network=mainnet?'mainnet':'testnet-10';
export const prefix=mainnet?'kaspa':'kaspatest';
export const label=mainnet?'主网':'TN10';
export const unit=mainnet?'KAS':'TKAS';
export const networkKey=mainnet?'mainnet':'tn10';
export const passwordMin=mobile?8:12;
export const isRecipient=s=>typeof s==='string' && s.startsWith(prefix+':') && /^[a-z0-9]{61}$/.test(s.slice(prefix.length+1));
