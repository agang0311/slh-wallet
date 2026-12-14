// Standalone V2 mainnet delivery. Keep pack.mjs and its historical outputs separate.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {referenceTxId} from '../../base/src/transaction.js';
import {TN10,MAINNET} from '../../base/src/networks.js';
import {fillTemplate} from './template-slots.mjs';

if (process.argv.length!==3 || !process.argv[2]) throw Error('Usage: node slh-wallet/web/deliver.mjs <empty outdir>');
const out=resolve(process.argv[2]);
function checkOutput() {
  const dir=lstatSync(out,{throwIfNoEntry:false});
  if (dir && (!dir.isDirectory() || readdirSync(out).length)) throw Error('Expected an empty output directory, no symlinks');
}
checkOutput();
const web=fileURLToPath(new URL('.',import.meta.url));
const mods=join(web,'node_modules');
const read=name=>readFileSync(resolve(web,name),'utf8').replaceAll('\r\n','\n');
const hash=(data,encoding='base64')=>createHash('sha256').update(data).digest(encoding);

// Same flat lock and platform binary requirements as pack.mjs and pwa/build.mjs.
const locked=JSON.parse(read('package-lock.json')).packages;
const localPackages=[];
if (process.env.ESBUILD_BINARY_PATH) throw Error('Unset ESBUILD_BINARY_PATH');
for (const [path,pkg] of Object.entries(locked)) {
  if (!path || (pkg.optional && (!pkg.os.includes(process.platform) || !pkg.cpu.includes(process.arch)))) continue;
  const dir=resolve(web,path);
  const meta=JSON.parse(read(join(dir,'package.json')));
  if (!dir.startsWith(mods+sep) || realpathSync(dir)!==dir ||
      meta.name!==path.slice('node_modules/'.length) || meta.version!==pkg.version) throw Error(`Expected local locked package ${path}`);
  localPackages.push(dir+sep);
  if (pkg.optional) {
    const binary=join(dir,process.platform==='win32'?'esbuild.exe':'bin/esbuild');
    if (realpathSync(binary)!==binary) throw Error(binary);
  }
}
if (!localPackages.some(dir=>dir.startsWith(join(mods,'@esbuild')+sep))) throw Error('Missing locked esbuild platform package');
const {build}=createRequire(import.meta.url)(join(mods,'esbuild'));

// The published known-answer signature uses the original key. The worker's
// address, draft digests and transaction IDs must all use the mainnet template.
const generate=network=>JSON.parse(execFileSync('python3',['-B',join(web,'template.py'),network],{encoding:'utf8'}));
const original=Buffer.from(generate(TN10.networkId).redeem,'hex');
const sample=name=>readFileSync(resolve(web,'../wallet/fixtures/testnet-10-under1',name));
const pk=sample('pk.bin'),digest=sample('digest.bin'),sig=sample('signature.bin');
for (const [data,expected] of [
  [original,'6bf17800b20e0819629d33c2c2921893e755b42291cf4c25d581d3e5aae9bffa'],
  [pk,'d3c74b779de4f0851f8a7bb4381892ab24503fa9ea420f554aaf415f93626173'],
  [digest,'7d41b270ec00d9610fdae1865a9c01c656fa07afcebc39e5d8d7deb484266ddc'],
  [sig,'0b9341dfc27539ddfc31349dc2cfb6f99c2353402aa5db26766efde339de7103']
]) {
  if (hash(data,'hex')!==expected) throw Error('V2 public template or fixture changed');
}
function tag(id) {
  const bytes=Buffer.from(`Kaspa/SLH-DSA-SHA2-128s/pay/v2\x00${id}\x00`,'ascii');
  return Buffer.concat([Buffer.from([bytes.length]),bytes]);
}
const v2=generate(MAINNET.networkId),template=Buffer.from(v2.redeem,'hex');
const old=tag(TN10.networkId),pos=original.indexOf(old);
if (pos<0 || !template.equals(Buffer.concat([original.subarray(0,pos),tag(MAINNET.networkId),original.subarray(pos+old.length)])))
  throw Error('Unexpected V2 script or network domain');
const slots=fillTemplate(template,pk);
if (!v2.address.startsWith(MAINNET.addressPrefix+':') || v2.examples.length!==2) throw Error('Expected mainnet V2 examples');
for (const example of v2.examples) {
  const tx=JSON.parse(example.tx),[i]=tx.inputs;
  example.txId=referenceTxId({...tx,lockTime:BigInt(tx.lockTime),gas:BigInt(tx.gas),storageMass:0n,
    inputs:[{previousOutpoint:{transactionId:i.transactionId,index:i.index},signatureScript:'',sequence:BigInt(i.sequence),computeBudget:i.computeBudget}],
    outputs:tx.outputs.map(o=>({value:BigInt(o.amount),scriptPublicKey:{version:0,script:o.spk.slice(4)}}))});
}
const fixture={pk:pk.toString('hex'),digest:digest.toString('hex'),sig:sig.toString('hex'),address:v2.address,examples:v2.examples};
const contract={template:template.toString('base64'),slots,redeemBytes:template.length};
const words=read('../wallet/english.txt').trim().split('\n');

// Limit copy substitutions to their source, before bundling or hashing. Fail
// on template drift instead of silently keeping a stale network or unit.
function replaceOnce(source,from,to) {
  if (!source.includes(from) || source.indexOf(from)!==source.lastIndexOf(from)) throw Error(`Expected one occurrence of ${from}`);
  return source.replace(from,()=>to);
}
async function bundle(entry,modules) {
  const hot=entry==='online.js';
  const result=await build({absWorkingDir:web,entryPoints:[entry],bundle:true,write:false,charset:'utf8',
    define:{__SOLO__:'true'},platform:'browser',target:'es2022',format:'iife',metafile:true,legalComments:'inline',minifySyntax:true,
    plugins:[{name:'standalone',setup(ctx) {
      ctx.onResolve({filter:/^\.\/profile\.js$/},()=>({path:'wallet:profile',namespace:'local'}));
      ctx.onResolve({filter:/^wallet:/},args=>({path:args.path,namespace:'local'}));
      ctx.onLoad({filter:/.*/,namespace:'local'},({path})=>{
        if (!Object.hasOwn(modules,path)) throw Error(`Unexpected ${path} in ${entry}`);
        return {contents:JSON.stringify(modules[path]),loader:'json'};
      });
      // Shared policy.js has one fixed display unit in its estimate. Preserve
      // the calculation and every fee warning in the original function.
      if (hot) ctx.onLoad({filter:/policy\.js$/,namespace:'file'},({path})=>{
        if (path!==join(web,'policy.js')) return;
        return {contents:replaceOnce(read(path),' TKAS for this draft.',' KAS for this draft.'),loader:'js'};
      });
    }}]});
  for (const input of Object.keys(result.metafile.inputs)) {
    if (input.startsWith('local:wallet:')) continue;
    const path=realpathSync(resolve(web,input));
    if (path.includes(sep+'node_modules'+sep) ? !localPackages.some(dir=>path.startsWith(dir)) :
        !path.startsWith(web) && !path.startsWith(resolve(web,'../../base/src')+sep)) throw Error(`Unexpected bundle input ${input}`);
    if (hot ? /^(app|mnemonic|signer|vault|vault-format)\.js$|^node_modules\/@noble\/(ciphers|post-quantum)\//.test(input) :
        /^(online|network|endpoints|journal|prevout)\.js$|^\.\.\/\.\.\/base\/src\/(rpc|networks)\.js$/.test(input))
      throw Error(`Unexpected ${input} in ${entry}`);
  }
  if (result.outputFiles.length!==1) throw Error(`Expected a single script for ${entry}`);
  return result.outputFiles[0].text;
}

// mobile selects the eight-character vault minimum. Keep it off in Hot,
// where endpoints.js uses it to enable custom WSS nodes. Never expose the
// signer, its self-check vectors or the word list to the online entry point.
const cold={'wallet:profile':{mainnet:true,mobile:true},'wallet:template':contract,'wallet:words':{words}};
const hot={'wallet:profile':{mainnet:true,mobile:false},'wallet:template':contract};
cold['wallet:worker']=await bundle('signer.js',{...cold,'wallet:vectors':{fixture}});
const notices=['@noble/ciphers/LICENSE','@noble/post-quantum/LICENSE','@noble/hashes/LICENSE','qr/LICENSE-MIT','qr/LICENSE']
  .map(name=>name+'\n'+read(join(mods,name))).concat(read('../../LICENSE'),read('../../base/licenses/rusty-kaspa-ISC.txt')).join('\n');
const version='V2';
function mainnetPage(file) {
  let html=read(file).replace(/<!--fusion-->[\s\S]*?<!--\/fusion-->/g,'').replace('SLH Wallet v@@VERSION@@','SLH Wallet @@VERSION@@');
  const edits=[['Kaspa Testnet 10','Kaspa Mainnet'],['TN10 only · Unaudited','Mainnet'],['kaspatest:…',MAINNET.addressPrefix+':…']];
  if (file==='page.html') edits.push(
    ['Testnet funds only. Already using SLH V2?', 'Already using SLH V2 on mainnet?'],
    ['TESTNET 10','MAINNET'],['Testnet receiving address','Mainnet receiving address'],
    ['Use at least 12 characters.', 'Use at least 8 characters.'],
    ['Never use mainnet recovery words',''],
    ['Disconnect first. Use only a test backup. Create or restore, set a strong file password and save the encrypted wallet. Check the address and keep your recovery words and any BIP39 passphrase safe. Avoid cloud keyboards, clipboard sync and screenshots.',
      'Create or restore a mainnet wallet, set a file password and save the encrypted wallet. Recovery requires the 24 words and the original BIP39 passphrase if used. Check the restored address.'],
    [' A compromised device can steal passwords or sign while unlocked.',''],
    [' Keep it on the offline device. Use it with your password next time.', ' Use it with your password next time.']
  );
  else edits.push(['TN10 node','Mainnet node'],['ADDRESS SNAPSHOT · TN10','ADDRESS SNAPSHOT · MAINNET'],
    [' Keep all recovery words, passwords and encrypted wallets offline.','']);
  for (const [from,to] of edits) html=replaceOnce(html,from,to);
  html=html.replace(/\bTKAS\b/g,'KAS');
  if (/tn10|testnet|kaspatest|tkas|unaudited|<!--\/?fusion-->/i.test(html)) throw Error(`Unexpected standalone copy in ${file}`);
  return html;
}
async function page(file,entry,modules,label) {
  const script=('/*\n'+notices.replaceAll('*/','* /')+'\n*/\n'+await bundle(entry,modules))
    .replace(/<\/script/gi,match=>'<\\/'+match.slice(2));
  const css=read('styles.css')+(file==='online.html'?'\n'+read('online.css'):'');
  const header=`<header><div class="wrap bar"><div class="brand">SLH Wallet<span>${version}</span></div><b>${label}</b><span class="tag"><i></i> Mainnet</span></div></header>`;
  const parts={VERSION:version,HEADER:header,CSS:css,CSS_HASH:hash(css),JS:script,JS_HASH:hash(script)};
  if (file==='online.html') parts.NODES=[MAINNET.rest,...MAINNET.nodes].join(' ');
  return mainnetPage(file).replace(/@@([A-Z_]+)@@/g,(_,key)=>{
    if (!Object.hasOwn(parts,key)) throw Error(`Unknown placeholder ${key}`);
    return parts[key];
  });
}
const files={
  'slh-wallet-cold.html':await page('page.html','app.js',cold,'Offline'),
  'slh-wallet-hot.html':await page('online.html','online.js',hot,'Online')
};
mkdirSync(out,{recursive:true});
checkOutput();
for (const [name,html] of Object.entries(files)) {
  writeFileSync(join(out,name),html,{flag:'wx'});
  process.stdout.write(`${hash(html,'hex')}  ${name}\n`);
}
