import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {referenceTxId} from '../../../base/src/transaction.js';
import {TN10,MAINNET} from '../../../base/src/networks.js';
import {fillTemplate} from '../template-slots.mjs';

const here = fileURLToPath(new URL('.',import.meta.url));
const web = resolve(here,'..');
const mods = join(web,'node_modules');
const read = name => readFileSync(resolve(here,name),'utf8').replaceAll('\r\n','\n');
const hash = (data,encoding='base64') => createHash('sha256').update(data).digest(encoding);
const python = (file,...args) => JSON.parse(execFileSync('python3',['-B',resolve(here,file),...args],{encoding:'utf8'}));
const android=process.argv[3]==='--android';
if (process.argv.length!==(android?4:3) || !process.argv[2]) throw Error('用法：node slh-wallet/web/pwa/build.mjs <空的新输出目录> [--android]');
const out = resolve(process.argv[2]);
const existing = lstatSync(out,{throwIfNoEntry:false});
if (existing && (!existing.isDirectory() || readdirSync(out).length)) throw Error('输出目录必须为空且不能是符号链接');

// Keep the standalone packer's flat package lock and input boundaries.
const locked = JSON.parse(read('../package-lock.json')).packages;
const localPackages = [];
if (process.env.ESBUILD_BINARY_PATH) throw Error('请清除 ESBUILD_BINARY_PATH');
for (const [path,pkg] of Object.entries(locked)) {
  if (!path || (pkg.optional && (!pkg.os.includes(process.platform) || !pkg.cpu.includes(process.arch)))) continue;
  const dir = resolve(web,path);
  const meta = JSON.parse(read(join(dir,'package.json')));
  if (!dir.startsWith(mods+sep) || realpathSync(dir)!==dir ||
      meta.name!==path.slice('node_modules/'.length) || meta.version!==pkg.version) throw Error(path);
  localPackages.push(dir+sep);
  if (pkg.optional) {
    const binary = join(dir,process.platform==='win32'?'esbuild.exe':'bin/esbuild');
    if (realpathSync(binary)!==binary) throw Error(binary);
  }
}
if (!localPackages.some(dir=>dir.startsWith(join(mods,'@esbuild')+sep))) throw Error('缺少锁定的 esbuild 平台包');
const {build} = createRequire(import.meta.url)(join(mods,'esbuild'));
const sample = name => readFileSync(resolve(web,'../wallet/fixtures/testnet-10-under1',name));
const pinned = python('../template.py');
const original = Buffer.from(pinned.redeem,'hex'), pk = sample('pk.bin');
const digest = sample('digest.bin'), sig = sample('signature.bin');
for (const [data,expected] of [
  [original,'6bf17800b20e0819629d33c2c2921893e755b42291cf4c25d581d3e5aae9bffa'],
  [pk,'d3c74b779de4f0851f8a7bb4381892ab24503fa9ea420f554aaf415f93626173'],
  [digest,'7d41b270ec00d9610fdae1865a9c01c656fa07afcebc39e5d8d7deb484266ddc'],
  [sig,'0b9341dfc27539ddfc31349dc2cfb6f99c2353402aa5db26766efde339de7103']
]) {
  if (hash(data,'hex')!==expected) throw Error('V2 公共模板或样例已改变');
}
// Only the length-prefixed network domain may differ from the pinned V2 script.
function modulesFor(net) {
  const mainnet=net===MAINNET;
  const v2=mainnet?python('../template.py',net.networkId):pinned;
  const template=Buffer.from(v2.redeem,'hex');
  const tag=id=>{
    const bytes=Buffer.from(`Kaspa/SLH-DSA-SHA2-128s/pay/v2\x00${id}\x00`,'ascii');
    return Buffer.concat([Buffer.from([bytes.length]),bytes]);
  };
  const old=tag(TN10.networkId),pos=original.indexOf(old);
  if (pos<0 || !template.equals(Buffer.concat([original.subarray(0,pos),tag(net.networkId),original.subarray(pos+old.length)])))
    throw Error('V2 网络域或验证脚本发生意外变化');
  const slots=fillTemplate(template,pk);
  for (const example of v2.examples) {
    const tx = JSON.parse(example.tx), [i] = tx.inputs;
    example.txId = referenceTxId({...tx,lockTime:BigInt(tx.lockTime),gas:BigInt(tx.gas),storageMass:0n,
      inputs:[{previousOutpoint:{transactionId:i.transactionId,index:i.index},signatureScript:'',sequence:BigInt(i.sequence),computeBudget:i.computeBudget}],
      outputs:tx.outputs.map(o=>({value:BigInt(o.amount),scriptPublicKey:{version:0,script:o.spk.slice(4)}}))});
  }
  const fixture={pk:pk.toString('hex'),digest:digest.toString('hex'),sig:sig.toString('hex'),address:v2.address,examples:v2.examples};
  return {
    'wallet:profile':{mainnet,mobile:true},
    'wallet:template':{template:template.toString('base64'),slots,redeemBytes:template.length},
    'wallet:vectors':{fixture},
    'wallet:words':{words:read('../../wallet/english.txt').trim().split('\n')}
  };
}
async function bundle(entry,modules) {
  const result = await build({absWorkingDir:web,entryPoints:[entry],bundle:true,write:false,charset:'utf8',
    define:{__SOLO__:'false',__SLH_ANDROID__:String(android)},platform:'browser',target:'es2022',format:'iife',metafile:true,legalComments:'inline',
    plugins:[{name:'inline',setup(ctx) {
      ctx.onResolve({filter:/^\.\.?\/profile\.js$/},()=>({path:'wallet:profile',namespace:'local'}));
      ctx.onResolve({filter:/^wallet:/},args=>({path:args.path,namespace:'local'}));
      ctx.onLoad({filter:/.*/,namespace:'local'},({path})=>{
        if (!Object.hasOwn(modules,path)) throw Error(`未知内联模块 ${path}`);
        return {contents:JSON.stringify(modules[path]),loader:'json'};
      });
    }}]});
  for (const input of Object.keys(result.metafile.inputs)) {
    if (input.startsWith('local:wallet:')) continue;
    const path = realpathSync(resolve(web,input));
    if (path.includes(sep+'node_modules'+sep) ? !localPackages.some(dir=>path.startsWith(dir)) :
        !path.startsWith(web+sep) && !path.startsWith(resolve(web,'../../base/src')+sep)) throw Error(`意外的打包输入 ${input}`);
  }
  if (result.outputFiles.length!==1) throw Error(`需要单文件脚本 ${entry}`);
  return result.outputFiles[0].text;
}
const notices = ['@noble/ciphers/LICENSE','@noble/post-quantum/LICENSE','@noble/hashes/LICENSE','qr/LICENSE-MIT','qr/LICENSE']
  .map(name=>name+'\n'+read(join(mods,name))).concat(read('../../../LICENSE'),read('../../../base/licenses/rusty-kaspa-ISC.txt')).join('\n');
async function page(file,entry,modules,extra) {
  const script = ('/*\n'+notices.replaceAll('*/','* /')+'\n*/\n'+await bundle(entry,modules))
    .replace(/<\/script/gi,match=>'<\\/'+match.slice(2));
  const parts = {JS:script,JS_HASH:hash(script),...extra};
  return read(file).replace(/@@([A-Z_]+)@@/g,(_,key)=>{
    if (!Object.hasOwn(parts,key)) throw Error(`未知占位符 ${key}`);
    return parts[key];
  });
}
const css = read('style.css');
const files = {'manifest.webmanifest':read('manifest.webmanifest')};
for (const net of [MAINNET,TN10]) {
  const main=net===MAINNET,modules=modulesFor(net);
  modules['wallet:worker']=await bundle('signer.js',modules);
  modules['wallet:binding-worker']=await bundle('pwa/binding-worker.js',modules);
  const LABEL=main?'主网':'TN10';
  const file=main?'index.html':'tn10.html';
  const html=await page('index.html','pwa/app.js',modules,{
    CSS:css,CSS_HASH:hash(css),LABEL,UNIT:main?'KAS':'TKAS',PREFIX:net.addressPrefix,MIN_PASSWORD:'8'
  });
  files[file]=android?html
    .replace(/<link rel="manifest"[^>]+>/,'')
    .replace("worker-src 'self' blob:","worker-src blob:")
    .replace('建议先添加到主屏幕，再从主屏幕打开并创建钱包。系统可能将主屏幕应用与浏览器的数据分开保存。','钱包保存在此应用内，可在钱包管理中导出加密文件。'):html;
  files[main?'mainnet-relay.html':'relay.html']=await page('relay.html','pwa/relay.js',modules,{
    LABEL,NODES:[net.rest,'wss:'].join(' ')
  });
}
if (android) delete files['manifest.webmanifest'];
const icons = python('icons.py');
for (const size of [180,192,512]) files[`icon-${size}.png`] = Buffer.from(icons[size],'base64');
const hashes = Object.fromEntries(Object.entries(files).map(([name,data])=>[name,hash(data,'hex')]));
if (!android) files['sw.js'] = read('sw.js').replace('__PRECACHE__',JSON.stringify(hashes,null,2));
files['SHA256SUMS.txt']=Object.keys(files).sort().map(name=>`${hash(files[name],'hex')}  ${name}\n`).join('');
if (!existing) mkdirSync(out,{recursive:true});
for (const [name,data] of Object.entries(files)) writeFileSync(join(out,name),data,{flag:'wx'});
