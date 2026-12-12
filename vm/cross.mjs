// In-memory comparisons against the wallet's actual JS entry points and local npm install.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {build} from '../slh-wallet/web/node_modules/esbuild/lib/main.js';
import {slh_dsa_sha2_128s as slh} from '../slh-wallet/web/node_modules/@noble/post-quantum/slh-dsa.js';
import {jsonText} from '../base/src/json.js';
import {spkToAddress} from '../base/src/address.js';
import {reconstruct} from '../slh-wallet/web/reconstruct.js';

const web = fileURLToPath(new URL('../slh-wallet/web/',import.meta.url));
const pub = readFileSync(web+'../wallet/fixtures/testnet-10-under1/pk.bin');
const template = Buffer.from(JSON.parse(execFileSync('python3',['-B',web+'template.py'])).redeem,'hex');
const slots = [];
for (const half of [0,16]) {
  const literal = pub.subarray(half,half+16);
  for (let i=template.indexOf(literal); i!==-1; i=template.indexOf(literal,i+16)) {
    slots.push([i,half]);
    template.fill(0,i,i+16);
  }
}
const contents = JSON.stringify({slots,template:template.toString('base64'),redeemBytes:template.length});
const bundle = await build({stdin:{contents:`export * from './payment.js'; export * from './inspect.js';
  export * from './public-json.js';`,resolveDir:web},bundle:true,write:false,format:'esm',
  plugins:[{name:'template',setup(b) {
    b.onResolve({filter:/^wallet:template$/},()=>({path:'template',namespace:'wallet'}));
    b.onLoad({filter:/.*/,namespace:'wallet'},()=>({contents,loader:'json'}));
  }}]});
const wallet = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const bytes = s => Uint8Array.from(Buffer.from(s,'hex'));
// Called only through a private pipe from test_vm.py. No persistent fixtures.
function synthetic() {
  if (process.stdout.isTTY) throw Error('Run test_vm.py to use this fixture');
  const {publicKey,secretKey} = slh.keygen(crypto.getRandomValues(new Uint8Array(48)));
  try {
    const watch = wallet.watchOf(publicKey);
    const coin = {transactionId:'95'.repeat(32),index:7,amount:'100000000',spk:watch.spk};
    const recipient = spkToAddress({version:0,script:'20'+'11'.repeat(32)+'ac'},'kaspatest');
    const plan = wallet.plan(watch,{coin,recipient,payment:'0.40',fee:'0.20',sequence:'7'});
    const sig = slh.sign(bytes(plan.digest),secretKey);
    const {signed} = wallet.exportSigned(plan,watch,sig);
    return {signed,pk:watch.pk,digest:plan.digest,txId:plan.txId};
  } finally { secretKey.fill(0); }
}

async function compare(row) {
  const [pk,sig,msg] = [row.pk,row.sig,row.msg].map(bytes);
  const answer = {noble:slh.verify(sig,msg,pk),reconstruct:await reconstruct(pk,sig,msg)};
  if (row.tx) {
    const watch = wallet.watchOf(pk), raw = wallet.readPublic(JSON.stringify(row.tx));
    const [coin] = row.tx.inputs;
    const check = tx => wallet.inspect(tx,wallet.identify(tx,watch),[coin]);
    const {p,rpc:exported} = await check(raw);
    const rpc = wallet.readPublic(jsonText(exported));
    await check(rpc);
    const rejected = [];
    for (const [name, target, mutate] of [
      ['computeBudget',raw,t=>t.inputs[0].computeBudget++],
      ['storageMass',rpc,t=>t.storageMass++],
      ['pushEncoding',raw,t=>t.inputs[0].signatureScript='4e'+coin.signatureScript.slice(2,6)+'0000'+coin.signatureScript.slice(6)],
      ['sameLengthHeader',raw,t=>t.inputs[0].signatureScript='4c'+coin.signatureScript.slice(2)]
    ]) {
      const copy = structuredClone(target);
      mutate(copy);
      try { await check(copy); } catch { rejected.push(name); }
    }
    Object.assign(answer, {rejected,template:Buffer.from(wallet.redeem(pk)).equals(Buffer.from(coin.signatureScript.slice(7864*2),'hex')),
      address:watch.address,spk:watch.spk,digest:p.digest,txId:p.txId,compute:Number(p.mass.computeMass),
      storage:Number(p.mass.storageMass),transient:Number(p.mass.transientMass)});
  }
  return answer;
}

if (process.argv[2] === '--synthetic') {
  process.stdout.write(JSON.stringify(synthetic()));
} else {
  const answers = [];
  for (const row of JSON.parse(readFileSync(0,'utf8'))) answers.push(await compare(row));
  process.stdout.write(JSON.stringify(answers));
}
