import {decodeQRBatch} from 'qr/decode.js';
import {decodeAddress,encodeAddress} from '../../../base/src/address.js';
import {check} from '../../../base/src/bytes.js';
import {prefix} from '../domain.js';
import {android,nativeCall} from './device.js';
import {t} from './i18n.js';
import {$,text,page,note} from './ui.js';

// Read only the address. An optional decimal amount is never copied to the form.
// Do not navigate to a URL or honor any other instructions from a QR code.
function recipient(value,ownAddress) {
  check(typeof value==='string' && value.length<=128 && !/[^\x21-\x7e]/.test(value),'QR_INVALID');
  const match=/^((?:kaspa|kaspatest):[a-z0-9]{61})(?:\?amount=([0-9]{1,12}(?:\.[0-9]{1,8})?))?$/i.exec(value);
  check(match,'QR_INVALID');
  let decoded;
  try { decoded=decodeAddress(match[1]); } catch { throw new Error('QR_INVALID'); }
  check(decoded.prefix===prefix,'QR_NETWORK');
  const address=encodeAddress(decoded.version,decoded.payload,prefix);
  check(address===match[1].toLowerCase(),'QR_INVALID');
  check(address!==ownAddress,'QR_SELF');
  return {address,hasAmount:match[2]!==undefined};
}

// Use the wallet's bundled QR decoder, including on iOS without BarcodeDetector.
async function readImage(source,w,h,live) {
  const width=live?Math.min(w,h):w,height=live?width:h;
  const scale=Math.min(1,(live?640:1280)/Math.max(width,height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*scale); canvas.height=Math.round(height*scale);
  let pixels;
  try {
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='white'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,(w-width)/2,(h-height)/2,width,height,0,0,canvas.width,canvas.height);
    pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const [results]=await decodeQRBatch([pixels],{maxSize:{width:pixels.width,height:pixels.height},timeLimit:live?35:250});
    const values=results.filter(result=>typeof result==='string');
    check(values.length<=1,'QR_MULTIPLE');
    return values[0];
  } finally { pixels?.data.fill(0); canvas.width=canvas.height=1; }
}

async function readPhoto(file) {
  let image;
  try {
    check(file?.size && file.size<=12*1024*1024 && /^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type),'PHOTO');
    image=await createImageBitmap(file);
    check(image.width>0 && image.height>0 && image.width*image.height<=50000000,'PHOTO');
    const value=await readImage(image,image.width,image.height,false);
    check(value!==undefined,'QR_MISSING');
    return value;
  } catch(e) {
    if (['QR_MULTIPLE','QR_MISSING'].includes(e.message)) throw e;
    throw new Error('PHOTO');
  } finally { image?.close(); }
}

function camera(signal) {
  const video=$('camera'),cancel=$('cancelScan');
  const session=new AbortController();
  let stream,timer,deadline,done=false;
  return new Promise((resolve,reject)=>{
    function finish(value,error) {
      if (done) return;
      done=true; clearTimeout(timer); clearTimeout(deadline);
      signal.removeEventListener('abort',stop); cancel.onclick=null;
      session.abort(); stream?.getTracks().forEach(track=>track.stop());
      video.pause(); video.srcObject=null;
      if (error) reject(new Error(error)); else resolve(value);
    }
    function stop() { finish(null); }
    async function scan() {
      if (done) return;
      if (document.hidden) return stop();
      if (!stream.active) return finish(null,'CAMERA');
      if (video.readyState>=2 && video.videoWidth && video.videoHeight) {
        try {
          const value=await readImage(video,video.videoWidth,video.videoHeight,true);
          if (value!==undefined) return finish(value);
        } catch(e) { return finish(null,e.message==='QR_MULTIPLE'?e.message:'CAMERA'); }
      }
      if (!done) timer=setTimeout(scan,150);
    }
    async function open() {
      if (android) await nativeCall('scanCamera',{},session.signal);
      if (done) return;
      const input=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960}}});
      // getUserMedia may resolve after the user canceled or the wallet locked.
      if (done) { input.getTracks().forEach(track=>track.stop()); return; }
      stream=input;
      if (document.hidden) return stop();
      video.muted=true; video.srcObject=stream; await video.play();
      if (done) return;
      text('cameraState',t('Center one receiving QR code inside the frame.','将一个收款二维码对准取景框。'));
      void scan();
    }
    signal.addEventListener('abort',stop,{once:true});
    cancel.onclick=stop;
    deadline=setTimeout(()=>finish(null,stream?'QR_MISSING':'CAMERA'),60000);
    text('cameraState',t('Opening camera…','正在打开相机…'));
    open().catch(()=>finish(null,'CAMERA'));
  });
}

export function initScan({on,run,watch,active,compose,clearDraft,apply}) {
  const picker=$('qrFile');
  function fill(value,signal) {
    active(signal);
    if (!watch() || $('compose').hidden) return;
    const {address,hasAmount}=recipient(value,watch().address);
    if (($('to').value || $('pay').value) && !window.confirm(t(
      'Use the scanned address and clear the current amount?',
      '使用扫描到的地址并清空原金额？'))) return;
    active(signal);
    apply(address);
    note(hasAmount?t('Only the address was copied. Enter the payment amount yourself.','仅填入收款地址，未采用二维码中的金额。请手动填写金额。'):
      t('Address scanned. Check the recipient and enter the amount.','已识别地址，请核对收款人并填写金额。'));
  }
  async function live(signal) {
    page('scanner');
    let value;
    try { value=await camera(signal); }
    finally { if (!signal.aborted) { active(signal); compose(); } }
    if (!signal.aborted && value!==null) fill(value,signal);
  }
  on('homeScan',signal=>{ clearDraft(); return live(signal); });
  on('scan',live);
  const reading=t('Reading QR code on this device…','正在本机识别二维码…');
  if (android) {
    on('photo',async signal=>{
      let result;
      try { result=await nativeCall('qrPhoto',{},signal); }
      catch(e) { if (e.message==='CANCELLED') return; throw e; }
      active(signal);
      check(typeof result?.jpeg==='string' && result.jpeg.length<=4000000,'PHOTO');
      const bytes=Uint8Array.from(atob(result.jpeg),c=>c.charCodeAt(0));
      try { fill(await readPhoto(new Blob([bytes],{type:'image/jpeg'})),signal); }
      finally { bytes.fill(0); }
    },reading);
  } else {
    on('photo',()=>{
      const owner=watch();
      picker.value='';
      picker.onchange=()=>{
        const file=picker.files[0]; picker.value=''; picker.onchange=null;
        if (file && owner===watch() && !$('compose').hidden) run(reading,async signal=>fill(await readPhoto(file),signal));
      };
      picker.click();
    });
  }
}
