// Generate V2 bytecode and public examples. No signing, verification or VM execution.
import {execFileSync} from 'node:child_process';
import {referenceTxId} from '../../base/src/transaction.js';
import {TN10} from '../../base/src/networks.js';
import {createHash} from 'node:crypto';
import {readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {fillTemplate} from './template-slots.mjs';

const here = fileURLToPath(new URL('.',import.meta.url));
const mods = resolve(here,'node_modules');
const read = name => readFileSync(resolve(here,name),'utf8').replaceAll('\r\n','\n');
// This project has a flat lockfile. Refuse missing, linked or wrong-version
// packages before esbuild or Node can search an ancestor's node_modules.
const locked = JSON.parse(read('package-lock.json')).packages;
const localPackages = [];
try {
  if (process.env.ESBUILD_BINARY_PATH) throw Error('Unset ESBUILD_BINARY_PATH');
  for (const [path,pkg] of Object.entries(locked)) {
    if (!path || (pkg.optional && (!pkg.os.includes(process.platform) || !pkg.cpu.includes(process.arch)))) continue;
    const dir = resolve(here,path);
    const meta = JSON.parse(read(join(dir,'package.json')));
    if (!dir.startsWith(mods+sep) || realpathSync(dir)!==dir ||
        meta.name!==path.slice('node_modules/'.length) || meta.version!==pkg.version) throw Error(path);
    localPackages.push(dir+sep);
    if (pkg.optional) {
      const binary = join(dir,process.platform==='win32'?'esbuild.exe':'bin/esbuild');
      if (realpathSync(binary)!==binary) throw Error(binary);
    }
  }
  if (!localPackages.some(p=>p.startsWith(join(mods,'@esbuild')+sep))) throw Error('Unsupported esbuild platform');
} catch (cause) {
  throw Error('Expected local locked packages. Run npm ci --prefix slh-wallet/web --ignore-scripts', {cause});
}
const {build} = createRequire(import.meta.url)(join(mods,'esbuild'));
const sample = name => readFileSync(resolve(here,'../wallet/fixtures/testnet-10-under1',name));
const v2 = JSON.parse(execFileSync('python3',['-B',join(here,'template.py')],{encoding:'utf8'}));
const pk = sample('pk.bin'), template = Buffer.from(v2.redeem,'hex');
// Pin the unmodified V2 public template and historical known-answer inputs to v0.1.0.
for (const [data,expected] of [
  [template,'6bf17800b20e0819629d33c2c2921893e755b42291cf4c25d581d3e5aae9bffa'],
  [pk,'d3c74b779de4f0851f8a7bb4381892ab24503fa9ea420f554aaf415f93626173'],
  [sample('digest.bin'),'7d41b270ec00d9610fdae1865a9c01c656fa07afcebc39e5d8d7deb484266ddc'],
  [sample('signature.bin'),'0b9341dfc27539ddfc31349dc2cfb6f99c2353402aa5db26766efde339de7103']
]) {
  if (createHash('sha256').update(data).digest('hex')!==expected) throw Error('V2 public template or fixture changed');
}
const slots = fillTemplate(template,pk);
// Retain the published SLH signature as a standalone crypto known-answer vector.
// The V2 transaction examples use the new address and never reuse a V1 signature.
for (const example of v2.examples) {
  const tx = JSON.parse(example.tx), [i] = tx.inputs;
  example.txId = referenceTxId({...tx,lockTime:BigInt(tx.lockTime),gas:BigInt(tx.gas),storageMass:0n,
    inputs:[{previousOutpoint:{transactionId:i.transactionId,index:i.index},signatureScript:'',sequence:BigInt(i.sequence),computeBudget:i.computeBudget}],
    outputs:tx.outputs.map(o=>({value:BigInt(o.amount),scriptPublicKey:{version:0,script:o.spk.slice(4)}}))});
}
const fixture = {pk:pk.toString('hex'),digest:sample('digest.bin').toString('hex'),
  sig:sample('signature.bin').toString('hex'),address:v2.address,examples:v2.examples};
const modules = {
  'wallet:template':{template:template.toString('base64'),slots,redeemBytes:template.length},
  'wallet:vectors':{fixture},
  'wallet:words':{words:read('../wallet/english.txt').trim().split('\n')}
};
async function bundle(entry,solo=false) {
  const result = await build({absWorkingDir:here,entryPoints:[entry],bundle:true,write:false,charset:'utf8',
    define:{__SOLO__:String(solo),...(entry==='online.js' ? {__COINS_WORKER__:JSON.stringify(coinsWorker)} : {})},
    platform:'browser',target:'es2022',format:'iife',metafile:true,legalComments:'inline',
    plugins:[{name:'inline',setup(ctx) {
      ctx.onResolve({filter:/^wallet:/},args=>({path:args.path,namespace:'local'}));
      ctx.onLoad({filter:/.*/,namespace:'local'},args=>({contents:JSON.stringify(modules[args.path]),loader:'json'}));
    }}]});
  for (const input of Object.keys(result.metafile.inputs)) {
    if (input.startsWith('local:wallet:')) continue;
    const path = realpathSync(resolve(here,input));
    if (path.includes(sep+'node_modules'+sep) ? !localPackages.some(dir=>path.startsWith(dir)) :
        !path.startsWith(here) && !path.startsWith(resolve(here,'../../base/src')+sep)) {
      throw Error(`Unexpected bundle input ${input}. Run npm ci --prefix slh-wallet/web --ignore-scripts`);
    }
  }
  return result.outputFiles[0].text;
}
// Only the Hot entry receives this script. The Worker has no transport or signing code.
const coinsWorker = await bundle('coins-worker.js');
modules['wallet:worker'] = await bundle('signer.js');
const version = JSON.parse(read('package.json')).version;
const notices = ['@noble/ciphers/LICENSE','@noble/post-quantum/LICENSE','@noble/hashes/LICENSE','qr/LICENSE-MIT','qr/LICENSE']
  .map(name => name+'\n'+read(join(mods,name))).concat(read('../../base/licenses/rusty-kaspa-ISC.txt')).join('\n');
const css = read('styles.css');
const onlineCss = css + '\n' + read('online.css');
const hash = (s,enc='base64') => createHash('sha256').update(s).digest(enc);
const nodes = [TN10.rest,...TN10.nodes].join(' ');
const license = '/*\n'+notices.replaceAll('*/','* /')+'\n*/\n';
const scriptOf = async (entry,solo=false) => (await bundle(entry,solo)).replace(/<\/script/gi,'<\\/script');
const fill = (file,script,extra={}) => {
  const styles = file === 'online.html' ? onlineCss : css;
  const parts = {VERSION:version,CSS:styles,JS:script,JS_HASH:hash(script),CSS_HASH:hash(styles),NODES:nodes,HEADER:'',...extra};
  return read(file).replace(/<!--fusion-->([\s\S]*?)<!--\/fusion-->/g,parts.HEADER ? '' : '$1')
    .replace(/@@([A-Z_]+)@@/g,(_,key)=>parts[key]);
};
const cold = await scriptOf('app.js'), hot = await scriptOf('online.js');
modules['wallet:pages'] = {cold:fill('page.html',cold),hot:fill('online.html',hot)};
const shell = license+await scriptOf('shell.js');
// srcdoc inherits the parent policy. Each child also has its own stricter meta policy.
const html = fill('shell.html',shell,{SCRIPTS:[shell,cold,hot].map(s=>`'sha256-${hash(s)}'`).join(' '),ONLINE_CSS_HASH:hash(onlineCss)});
function emit(name,content) {
  const line = `${hash(content,'hex')}  ${name}\n`;
  writeFileSync(resolve(here,'..',name),content);
  writeFileSync(resolve(here,'..',name+'.sha256'),line);
  process.stdout.write(line);
  return line;
}
function header(label) {
  return `<header><div class="wrap bar"><div class="brand">SLH Wallet<span>v${version}</span></div><b>${label}</b><span class="tag"><i></i> Testnet 10</span></div></header>`;
}
// Separate entry points, not the shell with one tab hidden.
const offline = fill('page.html',license+await scriptOf('app.js',true),{HEADER:header('Offline')});
const online = fill('online.html',license+await scriptOf('online.js',true),{HEADER:header('Online')});
const manifest = emit('slh-wallet-cold.html',offline)+emit('slh-wallet-hot.html',online)+emit('slh-wallet.html',html);
writeFileSync(resolve(here,'..','SHA256SUMS.txt'),manifest);
