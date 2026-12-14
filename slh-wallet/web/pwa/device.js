// Only the APK build has this port. Never fall back to a remote wallet page.
import {zh} from './i18n.js';
export const android=__SLH_ANDROID__;
let port,serial=0,pending,capable=false;
export const hasBiometric=()=>capable;
export const fileDialog=()=>android && ['import','export','qrPhoto'].includes(pending?.operation);
export function connectNative() {
  if (!android) return;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('NATIVE')),12000);
    function receive(e) {
      // A WebMessagePort is transferred by WebView to the exact appassets origin.
      // Frames and ordinary same-document postMessage calls have a Window source.
      if (e.source!=null || e.data!=='slh-android-v1' || e.ports.length!==1 || port) return;
      window.removeEventListener('message',receive); clearTimeout(timer);
      port=e.ports[0];
      port.onmessage=event=>{
        let reply;
        try { reply=JSON.parse(event.data); } catch { return; }
        if (pending && reply.id===pending.id) pending.finish(reply.error,reply.result);
      };
      nativeCall('capabilities',{zh}).then(r=>{ capable=r.available===true; resolve(); },reject);
    }
    window.addEventListener('message',receive);
  });
}
export function nativeCall(operation,args,signal) {
  return new Promise((resolve,reject)=>{
    if (!port || pending || signal?.aborted) return reject(new Error('CANCELLED'));
    const id=++serial;
    function finish(error,result) {
      if (pending?.id!==id) return;
      pending=null; signal?.removeEventListener('abort',abort);
      if (error) reject(new Error(error)); else resolve(result);
    }
    function abort() {
      finish('CANCELLED');
      port.postMessage(JSON.stringify({id,operation:'cancel',args:{}}));
    }
    pending={id,operation,finish}; signal?.addEventListener('abort',abort,{once:true});
    try { port.postMessage(JSON.stringify({id,operation,args})); } catch { finish('NATIVE'); }
  });
}
export async function pickFile(kind,signal) {
  const {body}=await nativeCall('import',{kind},signal);
  if (typeof body!=='string' || !body || document.hidden) throw new Error('FILE');
  return body;
}
export function removeNativeKey(record) {
  if (android && record?.v===2) {
    const {pk,hash,id}=record;
    return nativeCall('delete',{pk,hash,id});
  }
}
