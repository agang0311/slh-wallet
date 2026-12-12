// Strict application input. The u64 field width is independent of supply limits.
export const SOMPI_PER_KAS = 100_000_000n;
export const U64_MAX = (1n << 64n) - 1n;

export function parseSompi(value) {
  if (typeof value === 'string') {
    if (value.length > 20 || !/^(0|[1-9][0-9]*)$/.test(value)) {
      throw new TypeError('Expected canonical nonnegative decimal sompi');
    }
    value = BigInt(value);
  }
  if (typeof value !== 'bigint') throw new TypeError('Expected a string or bigint amount');
  if (value < 0n || value > U64_MAX) throw new RangeError('Sompi outside the u64 range');
  return value;
}

export function kasToSompi(text) {
  if (typeof text !== 'string' || text.length > 21 || !/^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/.test(text)) {
    throw new TypeError('Expected a nonnegative decimal amount with up to eight fractional digits');
  }
  const [whole, fraction = ''] = text.split('.');
  return parseSompi(BigInt(whole) * SOMPI_PER_KAS + BigInt(fraction.padEnd(8, '0')));
}

export function sompiToKas(value) {
  const amount = parseSompi(value);
  const whole = amount / SOMPI_PER_KAS;
  const fraction = (amount % SOMPI_PER_KAS).toString().padStart(8, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

// Serialize amounts as decimal strings and parse them according to the field schema.
export function stringifyBigInts(value, space = 2) {
  return JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item, space);
}
