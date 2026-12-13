// Run the real page handlers in memory. Simulate the DOM, the verifier and the wire.
// No browser storage, network transport, key material or generated files are involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';

const here=fileURLToPath(new URL('.',import.meta.url));
async function bundle(entry) {
  const {outputFiles}=await build({absWorkingDir:here,entryPoints:[entry],bundle:true,write:false,
    platform:'browser',target:'es2022',define:{__SOLO__:'false'},plugins:[{name:'simulation',setup(ctx){
      ctx.onResolve({filter:/^wallet:/},args=>({path:args.path,namespace:'mock'}));
      ctx.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'module.exports={};'}));
      ctx.onLoad({filter:/\/bridge\.js$/},()=>({contents:`import {RpcError} from '../../base/src/rpc.js';
        export function requirePage() { sim.RpcError=RpcError; }
        export function bridge(mode,enter,leave) {
          Object.assign(sim,{enter,leave}); return {lock(){},forget(){},change(){}};
        }`}));
      ctx.onResolve({filter:/^\.\/(network|inspect|payment|prevout|coin-sync)\.js$/},args=>({path:args.path,namespace:'sim'}));
      ctx.onLoad({filter:/.*/,namespace:'sim'},()=>({contents:'module.exports=sim;'}));
    }}]});
  return outputFiles[0].text;
}
const online=await bundle('online.js'), shell=await bundle('shell.js');
const html=readFileSync(new URL('./online.html',import.meta.url),'utf8');
const id='a'.repeat(64), cursor='b'.repeat(64), op={transactionId:'c'.repeat(64),index:5};
const signed=JSON.stringify({inputs:[{previousOutpoint:op,signatureScript:'synthetic'}]});
const watch={address:'kaspatest:simulation'};
const plain=value=>JSON.parse(JSON.stringify(value));
function element(id) {
  return {id,value:'',children:[],selectedIndex:-1,checked:false,
    setAttribute(){},scrollIntoView(){},close(){},click(){},remove(){},addEventListener(){},
    append(...items){this.children.push(...items);},
    add(item){if(!this.children.length) {this.value=item.value; this.selectedIndex=0;} this.append(item);},
    replaceChildren(...items){this.value=''; this.children=items; this.selectedIndex=-1;}};
}
function page() {
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,element(id)]));
  const get=id=>elements.get(id);
  const sim={nodes:['wss://node.invalid'],targets:[],statuses:[],writes:[],reply:{pending:false},txid:id,signature:'synthetic',
    async withNode(url,signal,action,write){
      if(sim.down) throw new Error('NODE_DISCONNECTED');
      return action({guardChain(){if(sim.reorg)throw Error('CHAIN_READ_CHANGED');},async call(method,params){
        if(method==='getMempoolEntry') throw new sim.RpcError(method,`Transaction ${id} not found`);
        if(method==='getSink') return {sink:cursor};
        sim.writes.push({method,params,write});
        if(sim.timeout) throw new Error('RPC_TIMEOUT');
        return {transactionId:id};
      }});
    },
    async status(rpc,txid,at){sim.statuses.push({txid,at}); return sim.reply;},
    async reviewSigned(rpc,raw,w,{restore}){
      sim.targets.push(plain(op));
      if(sim.spent) throw new Error('SPENT');
      if(sim.failure) throw new Error(sim.failure);
      return {anchor:restore?'e'.repeat(64):undefined,advanced:!!sim.advanced,accepting:sim.advanced?cursor:null,observedAt:new Date().toISOString(),p:{txId:sim.txid,digest:cursor,tx:{inputs:[op],outputs:[{}]},mass:{},recipient:watch.address,
        pay:1n,cost:1n,total:2n,change:0n},rpc:{inputs:[{previousOutpoint:op,signatureScript:sim.signature}]}};
    },identify(){return watch;}, readWatch(){return watch;}};
  const document={hidden:false,addEventListener(k,f){sim[k]=f;},getElementById:get,querySelectorAll:()=>[...elements.values()],createElement:element};
  function Option(text,value){this.text=text; this.value=value;}
  class LocalURL extends URL {
    static createObjectURL(blob) {sim.download=blob; return 'blob:simulation';}
    static revokeObjectURL() {}
  }
  runInNewContext(online,{sim,document,Option,URL:LocalURL,Blob,crypto,setTimeout:()=>1,clearTimeout(){},performance,TextEncoder,TextDecoder,AbortController,structuredClone,
    window:{scrollTo(){},addEventListener(){}}});
  const accept=()=>{get('sessionConsent').checked=true; get('sessionConsent').onchange();};
  const click=async name=>{await get(name).onclick(); if(name==='verify' && !get('approval').hidden && !sim.decline) accept();};
  const consent=()=>{get('replayConsent').checked=true; get('replayConsent').onchange();};
  async function open(button,text){
    await click(button);
    const bytes=new TextEncoder().encode(text);
    get('file').files=[{size:bytes.length,arrayBuffer:async()=>bytes.buffer}];
    await get('file').onchange();
  }
  return {get,sim,click,consent,open};
}
async function attempt() {
  const ui=page();
  await ui.sim.enter({signed}); ui.sim.timeout=true;
  await ui.click('verify');
  assert.equal(ui.get('send').disabled,false,ui.get('notice').textContent);
  assert.equal(ui.get('balance').textContent,'—');
  assert.equal(ui.sim.writes.length,0);
  await Promise.all([ui.click('send'),ui.click('send')]);
  assert.deepEqual(ui.sim.targets,[op,op]);
  assert.equal(ui.sim.writes.length,1); assert.equal(ui.sim.writes[0].method,'submitTransaction');
  assert.equal(ui.sim.writes[0].write,true); assert.match(ui.get('attempt').textContent,/unknown/);
  return ui;
}
test('pre-submit failure, spent input or changed witness makes no attempt',async()=>{
  for(const failure of [{down:true},{spent:true},{signature:'changed'}]) {
    const {sim,click,get}=page(); await sim.enter({signed}); await click('verify');
    assert.equal(get('send').disabled,false); Object.assign(sim,failure);
    await click('send'); assert.match(get('verifyNote').textContent,/Not submitted/);
    assert.equal(sim.writes.length,0); assert.equal(get('send').disabled,true);
    assert.equal(sim.leave().journal.records.length,0);
  }
});
test('import after restart requires an exact file, explicit consent and fresh status twice',async()=>{
  const first=await attempt(); await first.click('clear');
  await first.click('exportJournal');
  const file=await first.sim.download.text();
  assert.deepEqual(JSON.parse(file).records,plain(first.sim.leave().journal.records));
  assert.doesNotMatch(file,/synthetic/);
  const {get,sim,click,consent,open}=page(); await sim.enter(null);
  await open('importSigned',signed); await click('verify');
  assert.equal(get('send').disabled,false);
  await open('importJournal',file);
  assert.equal(get('send').disabled,true); assert.equal(sim.statuses.length,0);
  sim.txid=cursor; await click('verify'); assert.match(get('notice').textContent,/Conflict/);
  sim.txid=id; sim.signature='changed'; await click('verify'); assert.match(get('notice').textContent,/different signed/);
  sim.signature='synthetic'; await click('verify');
  assert.match(get('send').textContent,/rebroadcast/); assert.equal(get('send').disabled,true);
  await click('send'); assert.equal(sim.writes.length,0);
  consent(); assert.equal(get('send').disabled,false); await click('send');
  assert.deepEqual(sim.statuses,[{txid:id,at:'e'.repeat(64)},{txid:id,at:'e'.repeat(64)}]);
  assert.deepEqual(sim.targets.slice(-2),[op,op]);
  assert.equal(sim.writes.length,1); assert.equal(get('replayConsent').checked,false);
  assert.equal(sim.leave().journal.records[0].status,'submitted');
});
test('a pending, accepted, unavailable or ambiguous status between review and send blocks replay',async()=>{
  const journal=(await attempt()).sim.leave().journal;
  for(const reply of [{pending:true},{hit:{txid:id,accepting:cursor}},{label:'Indexer hint'},null]) {
    const {get,sim,click,consent}=page(); await sim.enter({signed,journal});
    await click('verify'); consent(); assert.equal(get('send').disabled,false);
    sim.reply=reply; sim.down=reply===null; await click('send');
    assert.equal(sim.writes.length,0); assert.equal(get('send').disabled,true);
    await click('verify'); assert.equal(get('send').disabled,true);
  }
});
test('a new lookup or node change revokes replay approval, and a missing input blocks the final write',async()=>{
  const journal=(await attempt()).sim.leave().journal;
  const {get,sim,click,consent}=page(); await sim.enter({signed,journal});
  for(const revoke of [()=>click('checkRecord'),()=>get('node').onchange(),()=>{sim.spent=true; return click('send');}]) {
    await click('verify'); consent(); assert.equal(get('send').disabled,false);
    await revoke(); assert.equal(get('send').disabled,true); assert.equal(get('replayConsent').checked,false);
    await click('send'); assert.equal(sim.writes.length,0);
  }
  assert.equal(sim.leave().journal.records[0].outcome,'unknown');
});
test('manual lookup updates acceptance, warns on loss and never sends a replacement',async()=>{
  const {sim,click,get}=await attempt();
  sim.reply={hit:{txid:id,accepting:cursor,acceptingDaa:1n,confirmations:2n}};
  await click('checkRecord'); assert.match(get('state').textContent,/Full record/);
  sim.reply={pending:true}; await click('lookup'); assert.match(get('state').textContent,/reorganization/);
  sim.down=true; await click('lookup'); assert.equal(get('status').hidden,true);
  assert.equal(sim.writes.length,1); assert.equal(sim.leave().journal.records[0].status,'unavailable');
});
test('known pending and accepted status block first submission even without journal history',async()=>{
  for(const reply of [{pending:true},{hit:{txid:id,accepting:cursor,confirmations:1n,acceptingDaa:1n}}]){
    const {get,sim,click}=page();await sim.enter({signed});get('txid').value=id;sim.reply=reply;
    await click('lookup');await click('verify');assert.equal(get('send').disabled,true);assert.equal(sim.writes.length,0);
  }
});
test('node switch cannot turn missing into advanced approval, and an observed reorg cancels send',async()=>{
  const {get,sim,click}=page();await sim.enter({signed});sim.spent=true;await click('verify');
  get('node').onchange();sim.spent=false;sim.advanced=true;await click('verify');
  assert.match(get('notice').textContent,/previous check/);assert.equal(get('send').disabled,true);
  sim.advanced=false;await click('verify');assert.equal(get('send').disabled,false);
  sim.reorg=true;await click('send');assert.equal(sim.writes.length,0);
});
test('restored claims cannot overwrite a locally known acceptance, including on a node switch',async()=>{
  const journal=(await attempt()).sim.leave().journal;
  const {sim,click,get,open}=page();await sim.enter({signed});get('txid').value=id;
  sim.reply={hit:{txid:id,accepting:cursor,confirmations:1n,acceptingDaa:1n}};await click('lookup');
  await open('importJournal',JSON.stringify(journal));get('node').onchange();sim.reply={pending:false};
  await click('verify');assert.equal(get('send').disabled,true);assert.match(get('notice').textContent,/acceptance/);
  assert.equal(sim.writes.length,0);
});
test('session consent and separate advanced approval are both mandatory',async()=>{
  const {sim,get,click}=page(); sim.decline=true; sim.advanced=true;
  await sim.enter({signed}); await click('verify');
  assert.equal(get('send').disabled,true);
  assert.match(get('verifyNote').textContent,/current UTXO availability not verified/);
  get('advancedConsent').checked=true; get('advancedConsent').onchange();
  assert.equal(get('send').disabled,true);
  await click('send'); assert.equal(sim.writes.length,0);
  get('sessionConsent').checked=true; get('sessionConsent').onchange();
  assert.equal(get('send').disabled,false); await click('send');
  assert.equal(sim.writes.length,1);
  assert.equal(JSON.parse(await sim.download.text()).records[0].status,'unknown');
});
test('advanced authorization does not survive hidden, cancel, changed evidence or missing input',async()=>{
  for (const revoke of [async ui=>ui.sim.visibilitychange(),ui=>ui.click('cancelReview'),ui=>{ui.sim.advanced=false;},ui=>{ui.sim.spent=true;}]) {
    const ui=page(); ui.sim.advanced=true; await ui.sim.enter({signed}); await ui.click('verify');
    ui.get('advancedConsent').checked=true; ui.get('advancedConsent').onchange();
    assert.equal(ui.get('send').disabled,false);
    await revoke(ui); await ui.click('send'); assert.equal(ui.sim.writes.length,0);
  }
});
test('shell preserves journal only for hot reentry and never forwards the offline envelope',async()=>{
  const journal=(await attempt()).sim.leave().journal;
  let frame, received;
  const listeners={}, controls={cold:element('cold'),hot:element('hot'),frame:element('frame')};
  const addEventListener=(event,fn)=>{listeners[event]=fn;};
  const document={getElementById:id=>controls[id],createElement:()=>{
    frame=element('iframe'); frame.contentWindow={postMessage:m=>{received=m.data;}}; return frame;
  }};
  runInNewContext(shell,{sim:{},document,window:{addEventListener},addEventListener,TextEncoder});
  const send=(mode,event,data)=>listeners.message({source:frame.contentWindow,data:{mode,event,data,locked:false}});
  const enter=mode=>{send(mode,'ready'); send(mode,'lock'); return received;};
  const offline={file:'encrypted-sentinel'};
  enter('cold'); send('cold','switch',{offline,watch,signed});
  assert.deepEqual(plain(enter('hot')),{watch,signed,journal:null});
  send('hot','switch',{watch,journal,signed:'must-never-cross'});
  assert.deepEqual(plain(enter('cold')),{watch,offline});
  send('cold','switch',{offline,signed,journal:null});
  const back=enter('hot'); assert.deepEqual(plain(back),{signed,journal:plain(journal)});
  const {sim,get,click}=page(); await sim.enter(back); await click('verify');
  assert.equal(get('send').disabled,true); assert.match(get('send').textContent,/rebroadcast/);
  const handoff=sim.leave(); assert.doesNotMatch(JSON.stringify(handoff),/synthetic|signatureScript/);
});
