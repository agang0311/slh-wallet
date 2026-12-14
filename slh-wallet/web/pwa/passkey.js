import {android,hasBiometric,nativeCall,removeNativeKey} from './device.js';
import source from 'wallet:binding-worker';
import {sha256} from '@noble/hashes/sha2.js';
import {hkdf} from '@noble/hashes/hkdf.js';
import {bytesToHex as hex,hexToBytes as bytes} from '@noble/hashes/utils.js';
import {ascii,check,same} from '../../../base/src/bytes.js';
import {readPublic} from '../public-json.js';
import {passwordMin} from '../domain.js';
import {label} from './i18n.js';
import {readVault} from '../vault-format.js';

const random=()=>crypto.getRandomValues(new Uint8Array(32));
const base64url=b=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const hex32=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const active=signal=>check(!signal?.aborted,'CANCELLED');

// Synchronous only. PRF support is established by an assertion on a separate tap.
export function canUsePasskey() {
  if (android) return hasBiometric();
  return !!(globalThis.isSecureContext && self===top && location.hostname && location.origin!=='null' &&
    globalThis.PublicKeyCredential &&
    typeof navigator.credentials?.create==='function' && typeof navigator.credentials?.get==='function' &&
    typeof globalThis.AuthenticatorAttestationResponse?.prototype.getAuthenticatorData==='function');
}

// Call directly from the gesture. Never preflight with an asynchronous capability query.
async function request(method,options,signal) {
  active(signal);
  check(canUsePasskey(),'PASSKEY_UNSUPPORTED');
  if (navigator.userActivation) check(navigator.userActivation.isActive,'PASSKEY_GESTURE');
  try {
    const credential=await navigator.credentials[method]({publicKey:options,signal});
    if (credential) return credential;
  } catch (error) {
    if (!signal?.aborted && !['AbortError','NotAllowedError','TimeoutError'].includes(error.name)) {
      throw new Error(error.name==='NotSupportedError' ? 'PASSKEY_UNSUPPORTED' : 'PASSKEY');
    }
  }
  throw new Error('CANCELLED');
}

function validate(credential,challenge,expectedId) {
  const {response,rawId}=credential;
  check(credential.type==='public-key' && credential.authenticatorAttachment==='platform' &&
    rawId instanceof ArrayBuffer && rawId.byteLength>0 && rawId.byteLength<=1023,'PASSKEY');
  const id=new Uint8Array(rawId);
  check(credential.id===base64url(id) && (!expectedId || same(id,expectedId)),'PASSKEY');
  let client;
  try { client=readPublic(new TextDecoder('utf-8',{fatal:true}).decode(response.clientDataJSON)); }
  catch { throw new Error('PASSKEY'); }
  check(client && client.type===(expectedId ? 'webauthn.get' : 'webauthn.create') &&
    client.challenge===base64url(challenge) && client.origin===location.origin &&
    (client.crossOrigin===undefined || client.crossOrigin===false) && client.topOrigin===undefined,'PASSKEY');

  const auth=new Uint8Array(expectedId ? response.authenticatorData : response.getAuthenticatorData?.());
  check(auth.length>=37 && same(auth.subarray(0,32),sha256(ascii(location.hostname))) &&
    (auth[32]&0x05)===0x05,'PASSKEY'); // UP and UV
  if (expectedId) {
    check(!(auth[32]&0x40) && response.signature?.byteLength>0,'PASSKEY');
  } else {
    // Attested credential data starts after the 37-byte header and a 16-byte AAGUID.
    check((auth[32]&0x40) && auth.length>55+id.length && (auth[53]<<8|auth[54])===id.length &&
      same(auth.subarray(55,55+id.length),id),'PASSKEY');
  }
  return hex(id);
}

export async function createCredential(pk,signal) {
  active(signal);
  check(hex32(pk),'MISMATCH');
  if (android) return {pk};
  const challenge=random(), userId=random(), name=`SLH ${label} `+pk.slice(-8)+' · '+hex(userId.subarray(0,3));
  const credential=await request('create',{
    challenge,rp:{id:location.hostname,name:'SLH Wallet'},user:{id:userId,name,displayName:name},
    pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
    authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
    attestation:'none',extensions:{prf:{}},timeout:60000
  },signal);
  active(signal);
  const id=validate(credential,challenge);
  return {v:1,origin:location.origin,pk,id,salt:hex(random())};
}

function context(record,file,bound) {
  const fields=bound ? 'file hash id origin pk salt v' : 'id origin pk salt v';
  check(record && Object.getPrototypeOf(record)===Object.prototype &&
    Object.keys(record).sort().join(' ')===fields,'BINDING');
  const {v,origin,pk,id,salt}=record;
  check(v===1 && origin===location.origin && hex32(pk) && hex32(salt) && typeof id==='string' &&
    id.length<=2046 && /^(?:[0-9a-f]{2})+$/.test(id),'BINDING');
  const original=readVault(file), hash=hex(sha256(ascii(file)));
  check(pk===original.pk,'MISMATCH');
  if (bound) {
    check(record.hash===hash,'MISMATCH');
    checkCopy(record.file,original);
  }
  return {v,origin,pk,id,salt,hash};
}
function checkCopy(file,original) {
  const copy=readVault(file);
  check(copy.pk===original.pk && copy.salt!==original.salt && copy.nonce!==original.nonce,'BINDING');
}

// Local key derivation only. The signer's authenticated vault unlock verifies the key and identity.
async function derive({v,origin,pk,id,salt,hash},signal) {
  const challenge=random(), rawId=bytes(id), input=bytes(salt);
  const credential=await request('get',{
    challenge,rpId:location.hostname,userVerification:'required',timeout:60000,
    allowCredentials:[{type:'public-key',id:rawId,transports:['internal']}],
    extensions:{prf:{eval:{first:input}}}
  },signal);
  const first=credential.getClientExtensionResults?.()?.prf?.results?.first;
  const secret=first instanceof ArrayBuffer ? new Uint8Array(first) : null;
  try {
    active(signal);
    validate(credential,challenge,rawId);
    check(secret?.length===32,'PRF');
    const info=ascii(JSON.stringify(['slh-wallet/1/passkey',v,origin,pk,id,hash]));
    return hkdf(sha256,secret,input,info,32);
  } finally { secret?.fill(0); }
}

function encryptCopy(file,password,secondary,signal) {
  return new Promise((resolve,reject)=>{
    let worker,url;
    const cancel=()=>finish('CANCELLED');
    function finish(error,copy) {
      signal?.removeEventListener('abort',cancel);
      worker?.terminate();
      if (url) URL.revokeObjectURL(url);
      if (error) reject(new Error(error));
      else resolve(copy);
    }
    try {
      url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
      worker=new Worker(url);
      worker.onerror=worker.onmessageerror=event=>{ event.preventDefault(); finish('WORKER'); };
      worker.onmessage=({data})=>finish(data.error,data.file);
      signal?.addEventListener('abort',cancel,{once:true});
      // Transfer the original password. The worker wipes its own clone of the derived key.
      worker.postMessage({file,password,secondary},[password.buffer]);
    } catch { finish('WORKER'); }
  });
}

export async function bindCredential(descriptor,file,password,signal) {
  if (android) {
    const {pk}=readVault(file),hash=hex(sha256(ascii(file)));
    let record,secondary;
    try {
      check(descriptor.pk===pk,'MISMATCH');
      const {id,iv,box,password:key}=await nativeCall('seal',{pk,hash},signal);
      record={v:2,pk,hash,id,iv,box};
      check(hex32(key),'BINDING'); secondary=bytes(key); active(signal);
      record.file=await encryptCopy(file,password,secondary,signal);
      active(signal); checkCopy(record.file,readVault(file));
      return {binding:record,password:secondary};
    } catch(e) {
      secondary?.fill(0);
      if (record) await removeNativeKey(record).catch(()=>{});
      throw e;
    } finally { if (password.byteLength) password.fill(0); }
  }
  let original,secondary;
  try {
    active(signal);
    check(password instanceof Uint8Array && password.length>=passwordMin && password.length<=1024,'PASSWORD');
    original=new Uint8Array(password);
  } finally {
    if (password instanceof Uint8Array && password.byteLength) password.fill(0);
  }
  const wipe=()=>{ if (original.byteLength) original.fill(0); };
  try {
    signal?.addEventListener('abort',wipe,{once:true});
    const binding=context(descriptor,file,false);
    secondary=await derive(binding,signal);
    active(signal);
    binding.file=await encryptCopy(file,original,secondary,signal);
    active(signal);
    checkCopy(binding.file,readVault(file));
    return {binding,password:secondary};
  } catch (error) {
    secondary?.fill(0);
    throw error;
  } finally {
    signal?.removeEventListener('abort',wipe);
    wipe();
  }
}

export async function unlockCredential(binding,file,signal) {
  active(signal);
  if (android) {
    const {v,pk,hash,id,iv,box}=binding,original=readVault(file);
    check(v===2 && pk===original.pk && hash===hex(sha256(ascii(file))),'BINDING');
    checkCopy(binding.file,original);
    const {password}=await nativeCall('open',{pk,hash,id,iv,box},signal);
    active(signal); check(hex32(password),'BINDING');
    return bytes(password);
  }
  const password=await derive(context(binding,file,true),signal);
  if (signal?.aborted) { password.fill(0); throw new Error('CANCELLED'); }
  return password;
}
