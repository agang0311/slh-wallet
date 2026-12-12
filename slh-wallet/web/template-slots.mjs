// Only the public seed and Merkle root literals vary in scriptgen.verifier(pk).
// Zero the matching 16-byte regions of the template Buffer in place.
export function fillTemplate(template,pk) {
  if (pk.length!==32) throw Error('Expected a 32-byte SLH public key');
  const slots = [];
  for (const half of [0,16]) {
    const literal = pk.subarray(half,half+16);
    for (let offset=template.indexOf(literal); offset!==-1; offset=template.indexOf(literal,offset+16)) {
      slots.push([offset,half]); template.fill(0,offset,offset+16);
    }
  }
  return slots;
}
