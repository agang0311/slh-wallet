// Independent reconstruction of FIPS 205 (SHA2-128s, pure, empty context),
// ported from crypto/slh205.py. Neither SHA-256 backend uses the signing library.
import {cat, same, le} from '../../base/src/bytes.js';
import {sha256} from '../../base/src/sha256.js';
async function hash(...parts) {
  const data = cat(...parts);
  if (!globalThis.crypto?.subtle) return sha256(data);
  return new Uint8Array(await crypto.subtle.digest('SHA-256',data));
}
const be = (n,width) => le(BigInt(n),width).reverse();
const num = bytes => bytes.reduce((a,b) => (a << 8n) | BigInt(b),0n);
export async function reconstruct(pk, sig, message) {
  if (pk.length !== 32 || sig.length !== 7856 || message.length !== 32) return false;
  let cursor = 0;
  const next = () => sig.subarray(cursor,(cursor += 16));
  const r = next(), seed = pk.slice(0,16), block = cat(seed,new Uint8Array(48));
  const md = await hash(r,seed,await hash(r,pk,new Uint8Array(2),message),new Uint8Array(4));
  const bits = num(md.slice(0,21));
  let tree = num(md.slice(21,28)) % (1n<<54n), leaf = Number(num(md.slice(28,30)) % 512n), layer = 0;
  async function tweak(kind, pair, height, index, value) {
    const addr = cat(Uint8Array.of(layer),be(tree,8),Uint8Array.of(kind),be(pair,4),be(height,4),be(index,4));
    return (await hash(block,addr,value)).slice(0,16);
  }
  async function path(node, index, height, type, pair) {
    for (let h=1; h<=height; h++) {
      const sibling = next();
      const children = index & 1 ? cat(sibling,node) : cat(node,sibling);
      index >>>= 1;
      node = await tweak(type,pair,h,index,children);
    }
    return node;
  }
  const roots = [];
  for (let i=0; i<14; i++) {
    const index = (i<<12) + Number((bits >> BigInt((13-i)*12)) & 4095n);
    roots.push(await path(await tweak(3,leaf,0,index,next()),index,12,3,leaf));
  }
  let root = await tweak(4,leaf,0,0,cat(...roots));
  for (; layer<7; layer++) {
    const digits = Array.from(root).flatMap(b => [b>>4,b&15]);
    const sum = digits.reduce((a,b) => a+15-b,0);
    digits.push(sum>>8,(sum>>4)&15,sum&15);
    const ends = [];
    for (let j=0; j<35; j++) {
      let x = next();
      for (let t=digits[j]; t<15; t++) x = await tweak(0,leaf,j,t,x);
      ends.push(x);
    }
    root = await path(await tweak(1,leaf,0,0,cat(...ends)),leaf,9,2,0);
    leaf = Number(tree & 511n); tree >>= 9n;
  }
  return cursor === sig.length && same(root,pk.subarray(16));
}
