// One job per worker. Only the encrypted copy leaves this worker.
import {hexToBytes} from '@noble/hashes/utils.js';
import {decryptVault,encryptVault} from '../vault.js';

self.onmessage=({data:{file,password,secondary}})=>{
  let vault;
  try {
    vault=decryptVault(password,file);
    const copy=encryptVault(secondary,vault.material,hexToBytes(vault.pk));
    self.postMessage({file:copy});
  } catch (error) {
    const code=['FILE','PASSWORD','DECRYPT'].includes(error.message) ? error.message : 'CRYPTO';
    self.postMessage({error:code});
  } finally {
    password.fill(0);
    secondary.fill(0);
    vault?.material.fill(0);
    self.close();
  }
};
