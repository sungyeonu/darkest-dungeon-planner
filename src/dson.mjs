// Decoder for Darkest Dungeon's binary "DSON" saves. Port of reference/dson.py.
// Differences from the reference: whole numbers and floats are told apart with the
// same heuristic, but ambiguous values come back as { i, f } only via rawNumber().
const MAGIC = 0xb101;

export function decode(buf) {
  if (buf.length < 64 || buf.readUInt32LE(0) !== MAGIC) throw Error('Not a DSON save file (bad magic)');
  const n1 = buf.readUInt32LE(20), m1off = buf.readUInt32LE(24);
  const n2 = buf.readUInt32LE(44), m2off = buf.readUInt32LE(48);
  const dlen = buf.readUInt32LE(56), doff = buf.readUInt32LE(60);
  if (doff + dlen > buf.length) throw Error('Truncated DSON save file');
  const children = [];
  for (let i = 0; i < n1; i++) {
    children.push({ direct: buf.readInt32LE(m1off + 16 * i + 8), all: buf.readInt32LE(m1off + 16 * i + 12) });
  }
  const data = buf.subarray(doff, doff + dlen);
  const fields = [];
  for (let i = 0; i < n2; i++) {
    const off = buf.readInt32LE(m2off + 12 * i + 4), info = buf.readInt32LE(m2off + 12 * i + 8);
    const nlen = (info >> 2) & 0x1ff;
    fields.push({ name: data.toString('utf8', off, off + nlen - 1), start: off + nlen, off,
      isObject: (info & 1) === 1, m1: (info >> 11) & 0xfffff });
  }
  fields.forEach((f, i) => { f.end = i + 1 < fields.length ? fields[i + 1].off : data.length; });

  function value({ start, end }) {
    if (end - start === 1) return data[start];
    const a = (start + 3) & ~3, size = end - a;
    if (size === 4) {
      const i = data.readInt32LE(a), f = data.readFloatLE(a);
      return Math.abs(f) > 0 && Math.abs(f) < 1e6 && Math.abs(i) > 1e6 ? { i, f: Math.round(f * 1000) / 1000 } : i;
    }
    if (size > 4) {
      const len = data.readInt32LE(a);
      const body = data.subarray(a + 4, end);
      if (len >= 0 && len <= body.length && body.length - len < 4) {
        const raw = body.subarray(0, len);
        if (raw.length >= 4 && raw.readUInt32LE(0) === MAGIC) return decode(Buffer.from(raw));
        return raw.toString('utf8').replace(/\0+$/, '');
      }
      if (size === 4 + 4 * len) return Array.from({ length: len }, (_, k) => data.readInt32LE(a + 4 + 4 * k));
    }
    return data.toString('hex', start, end);
  }
  function build(i) {
    const f = fields[i];
    if (!f.isObject) return value(f);
    const out = {};
    let at = i + 1;
    for (let k = 0; k < children[f.m1].direct; k++) {
      const c = fields[at];
      out[c.name in out ? `${c.name}#${at}` : c.name] = build(at);
      at += c.isObject ? children[c.m1].all + 1 : 1;
    }
    return out;
  }
  return { [fields[0].name]: build(0) };
}

// A 4-byte value that could be either is returned by decode() as { i, f }.
export const asInt = v => (v && typeof v === 'object' ? v.i : v);
export const asFloat = v => (v && typeof v === 'object' ? v.f : v);

// The game's string hash (base 53, signed 32 bit). Used for upgrade tree and town event ids.
export function ddHash(text) {
  let h = 0;
  for (const byte of Buffer.from(text, 'utf8')) h = (Math.imul(h, 53) + byte) | 0;
  return h;
}
