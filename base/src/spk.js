import {check, integer, unhex} from './bytes.js';

/** Human-readable node JSON uses big-endian u16 hex; hashing preimages use little-endian. */
export function parseSpk(raw) {
  check(typeof raw === 'string' && /^[0-9a-f]{4}(?:[0-9a-f]{2})*$/i.test(raw), 'SPK_FORMAT');
  return {version: parseInt(raw.slice(0, 4), 16), script: raw.slice(4).toLowerCase()};
}
export function spkText(spk) {
  integer(spk.version, 0, 65535);
  unhex(spk.script);
  return spk.version.toString(16).padStart(4, '0') + spk.script;
}
export function normalizeSpk(raw) {
  if (typeof raw === 'string') return parseSpk(raw);
  check(raw && typeof raw.script === 'string', 'SPK_FORMAT');
  const spk = {version: integer(raw.version, 0, 65535), script: raw.script.toLowerCase()};
  unhex(spk.script);
  return spk;
}
