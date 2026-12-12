// File inputs are untrusted. Read only the JSON subset used for public wallet data.
// Keep every integer exact, including unquoted REST amounts. Reject duplicate keys.
export function readPublic(text,{snapshot=false}={}) {
  if (typeof text!=='string' || text.length>(snapshot?8:1)*1024*1024) throw new Error('JSON');
  const limit=snapshot?160000:20000;
  let i = 0, nodes = 0;
  const fail = () => { throw new Error('JSON'); };
  const skip = () => { while (i < text.length && /[ \t\n\r]/.test(text[i])) i++; };
  function string() {
    if (text[i] !== '"') fail();
    const start = i++;
    while (i < text.length) {
      if (text[i++] === '"') return JSON.parse(text.slice(start, i));
      if (text[i - 1] === '\\') i++;
    }
    fail();
  }
  function parse(depth) {
    if (depth > 10 || ++nodes > limit) fail();
    skip();
    const c = text[i];
    if (c === '"') return string();
    if (c === '[' || c === '{') {
      const list = c === '[', end = list ? ']' : '}', value = list ? [] : Object.create(null);
      i++; skip();
      if (text[i] === end) { i++; return value; }
      for (;;) {
        if (list) value.push(parse(depth + 1));
        else {
          skip(); const key = string(); skip();
          if (Object.hasOwn(value, key) || text[i++] !== ':') fail();
          value[key] = parse(depth + 1);
        }
        skip(); const sep = text[i++];
        if (sep === end) return value;
        if (sep !== ',') fail();
      }
    }
    for (const [token, v] of [['true',true],['false',false],['null',null]]) {
      if (text.startsWith(token, i)) { i += token.length; return v; }
    }
    const start = i;
    while (i < text.length && /[0-9]/.test(text[i])) i++;
    const raw = text.slice(start, i);
    if (!/^(0|[1-9][0-9]{0,19})$/.test(raw)) fail();
    return BigInt(raw);
  }
  const result = parse(0); skip();
  if (i !== text.length) fail();
  return result;
}
