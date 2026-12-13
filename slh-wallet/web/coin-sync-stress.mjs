// Test pages only. Pass this function directly to Playwright frame.evaluate.
// Load a fresh Hot document per run. No real WebSocket is opened.
export function installCoinStress(count=10000) {
  if(![3,10000,10001,50000,100000].includes(count)) throw Error('COUNT');
  const watch={experimental:true,network:'testnet-10',contract:'slh-pay-v2',
    pk:'000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
    address:'kaspatest:pz7kg3wkykpc594xy324c24rnxrcd69u8uu5g7j9ttc5yufrgk30j823kjwck',
    spk:'0000aa20bd6445d625838a16a624555c2aa3998786e8bc3f39447a455af142712345a2f987'};
  const entry=index=>({address:watch.address,outpoint:{transactionId:'ab'.repeat(32),index},
    utxoEntry:{amount:100000000,blockDaaScore:1,scriptPublicKey:watch.spk,isCoinbase:false,covenantId:null}});
  // Generate ASCII outside the measured interval. Avoid a 100k object array.
  let body='';
  for(let i=0;i<count;i+=500) body+=(i?',':'')+Array.from({length:Math.min(500,count-i)},(_,j)=>JSON.stringify(entry(i+j))).join(',');
  const stats={count,ua:navigator.userAgent,methods:[],denied:0,frames:0,maxGapMs:0,peakSampledJsHeap:null};
  let start,last,request,socket;
  function tick() {
    const now=performance.now();
    stats.frames++; stats.maxGapMs=Math.max(stats.maxGapMs,now-last); last=now;
    const heap=performance.memory?.usedJSHeapSize;
    if(heap) stats.peakSampledJsHeap=Math.max(stats.peakSampledJsHeap??0,heap);
    request=requestAnimationFrame(tick);
  }
  window.WebSocket=class {
    constructor() {
      this.readyState=0;
      queueMicrotask(()=>{if(this.readyState===0){this.readyState=1; this.onopen?.();}});
    }
    close() { this.readyState=3; }
    send(text) {
      const {id,method,params}=JSON.parse(text);
      stats.methods.push(method);
      let result,raw;
      if(method==='getServerInfo') result={networkId:'testnet-10',hasUtxoIndex:true,isSynced:true,virtualDaaScore:1};
      else if(method==='getBlockDagInfo') result={network:'testnet-10'};
      else if(method==='getFeeEstimate') result={estimate:{normalBuckets:[{feerate:100}]}};
      else if(method==='subscribe' && params.UtxosChanged?.addresses?.[0]===watch.address) { result={id:1}; socket=this; }
      else if(method==='getUtxosByAddresses' && params.addresses?.[0]===watch.address) {
        raw=`{"id":${id},"params":{"entries":[${body}]}}`;
        stats.frameBytes=raw.length; stats.deliveryMs=performance.now()-start;
      } else { stats.denied++; throw Error('UNEXPECTED_RPC'); }
      queueMicrotask(()=>this.onmessage?.({data:raw??JSON.stringify({id,params:result})}));
    }
  };
  window.coinStress={
    run(action='refresh') {
      if(!['refresh','follow'].includes(action)) throw Error('ACTION');
      const refresh=document.getElementById(action);
      if(start!==undefined || refresh.disabled || document.getElementById('address').textContent!==watch.address) throw Error('WATCH');
      start=last=performance.now(); tick(); refresh.click();
    },
    finish() {
      cancelAnimationFrame(request);
      const text=id=>document.getElementById(id)?.textContent;
      return {...stats,elapsedMs:performance.now()-start,balance:text('balance'),status:text('count'),notice:text('notice'),
        options:document.getElementById('coins').options.length};
    },
    removeLast() {
      if(!socket || socket.readyState!==1) throw Error('RUN_FOLLOW_FIRST');
      socket.onmessage({data:JSON.stringify({method:'utxosChangedNotification',params:{UtxosChanged:{added:[],removed:[entry(count-1)]}}})});
    }
  };
  return watch;
}
