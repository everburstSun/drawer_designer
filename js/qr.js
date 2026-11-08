// ---- QR code generator (ISO/IEC 18004 model 2, error correction level M) ----
// Same steps as Project Nayuki's qrcodegen: segments -> codewords -> Reed-Solomon blocks -> matrix -> best mask.
// The head of the text goes in a byte segment and its longest tail made of QR_ALNUM characters in an
// alphanumeric segment, so a link whose payload sticks to those characters gives a smaller code.
const QR_ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
// level M, versions 1..40: error correction codewords per block, and number of blocks
const QR_ECC_LEN = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const QR_BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const QR_MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
];

// modules left for data and error correction once the function patterns are drawn
function qrRawModules(v) {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (v >= 7) r -= 36;
  }
  return r;
}
const qrDataLen = v => Math.floor(qrRawModules(v) / 8) - QR_ECC_LEN[v - 1] * QR_BLOCKS[v - 1];
function qrAlign(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2, step = Math.floor((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2, out = [6];
  for (let p = v * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
}

// GF(2^8) with the polynomial 0x11D
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z;
}
function rsDivisor(deg) {
  const r = new Array(deg).fill(0);
  r[deg - 1] = 1;
  for (let i = 0, root = 1; i < deg; i++, root = gfMul(root, 2)) {
    for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; }
  }
  return r;
}
function rsRemainder(data, div) {
  const r = div.map(() => 0);
  data.forEach(b => { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); });
  return r;
}

// penalty rules 1-4 of the standard; the mask with the lowest score is used
function qrPenalty(mod, size) {
  const at = (x, y) => mod[y * size + x];
  let p = 0, dark = 0;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < size; i++) {
    let run = 0, prev = -1, win = 0;
    for (let j = 0; j < size; j++) {
      const c = pass ? at(i, j) : at(j, i);
      if (c === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { run = 1; prev = c; }
      win = ((win << 1) | c) & 0x7FF;
      if (j >= 10 && (win === 0x5D0 || win === 0x05D)) p += 40; // 1:1:3:1:1 finder look-alike next to 4 light modules
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = at(x, y);
    dark += c;
    if (x + 1 < size && y + 1 < size && c === at(x + 1, y) && c === at(x, y + 1) && c === at(x + 1, y + 1)) p += 3;
  }
  const total = size * size;
  return p + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
}

// returns { size, mod } with mod[y * size + x] = 1 for dark, or null when the text does not fit version 40
function qrEncode(text) {
  let cut = text.length;
  while (cut > 0 && QR_ALNUM.includes(text[cut - 1])) cut--;
  if (cut > 0 && text.length - cut < 8) cut = text.length; // a short tail does not pay for its segment header
  const bytes = [...new TextEncoder().encode(text.slice(0, cut))], tail = text.slice(cut);
  const byteCount = v => (v < 10 ? 8 : 16), alnumCount = v => (v < 10 ? 9 : v < 27 ? 11 : 13);
  const need = v => (bytes.length ? 4 + byteCount(v) + bytes.length * 8 : 0)
    + (tail ? 4 + alnumCount(v) + 11 * (tail.length >> 1) + 6 * (tail.length & 1) : 0);
  let ver = 1;
  while (ver <= 40 && need(ver) > qrDataLen(ver) * 8) ver++;
  if (ver > 40) return null;

  const bits = [], put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  if (bytes.length) { put(4, 4); put(bytes.length, byteCount(ver)); bytes.forEach(b => put(b, 8)); }
  if (tail) {
    put(2, 4); put(tail.length, alnumCount(ver));
    for (let i = 0; i + 1 < tail.length; i += 2) put(QR_ALNUM.indexOf(tail[i]) * 45 + QR_ALNUM.indexOf(tail[i + 1]), 11);
    if (tail.length & 1) put(QR_ALNUM.indexOf(tail[tail.length - 1]), 6);
  }
  const cap = qrDataLen(ver) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - bits.length % 8) % 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xEC; data.length < cap / 8; pad ^= 0xEC ^ 0x11) data.push(pad);

  // split into blocks, add error correction, interleave
  const nb = QR_BLOCKS[ver - 1], eccLen = QR_ECC_LEN[ver - 1], raw = Math.floor(qrRawModules(ver) / 8);
  const nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = rsDivisor(eccLen), blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const d = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
    k += d.length;
    const e = rsRemainder(d, div);
    if (i < nShort) d.push(0);
    blocks.push(d.concat(e));
  }
  const cw = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= nShort) cw.push(b[i]); });

  // function patterns
  const size = ver * 4 + 17, mod = new Uint8Array(size * size), fn = new Uint8Array(size * size);
  const set = (x, y, dark) => { mod[y * size + x] = dark ? 1 : 0; fn[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  [[3, 3], [size - 4, 3], [3, size - 4]].forEach(([cx, cy]) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
    }
  });
  const al = qrAlign(ver), last = al.length - 1;
  al.forEach((ax, i) => al.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; // finder corners
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const format = mask => {
    let rem = mask; // level M is 00, so the 5 data bits are just the mask
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412, bit = i => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0); // reserve the area; the real bits follow once the mask is chosen
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const f = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((f >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3);
      set(a, b, dark); set(b, a, dark);
    }
  }

  // data in two-module columns, zigzagging up and down from the bottom right
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip the vertical timing line
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fn[y * size + x] && bi < cw.length * 8) { mod[y * size + x] = (cw[bi >>> 3] >>> (7 - (bi & 7))) & 1; bi++; }
    }
  }

  const applyMask = m => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y * size + x] && QR_MASKS[m](x, y)) mod[y * size + x] ^= 1;
  };
  let best = 0, bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    applyMask(m); format(m);
    const s = qrPenalty(mod, size);
    if (s < bestScore) { best = m; bestScore = s; }
    applyMask(m);
  }
  applyMask(best); format(best);
  return { size, mod };
}

// black on white with the 4-module quiet zone; one path, one run of dark modules per subpath
function qrSvg(text) {
  const q = qrEncode(text);
  if (!q) return null;
  const { size, mod } = q, v = size + 8;
  let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!mod[y * size + x]) continue;
    let n = 1;
    while (x + n < size && mod[y * size + x + n]) n++;
    d += `M${x} ${y}h${n}v1h-${n}z`;
    x += n - 1;
  }
  return { modules: v, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${v} ${v}" shape-rendering="crispEdges" role="img"><rect x="-4" y="-4" width="${v}" height="${v}" fill="#fff"/><path d="${d}" fill="#000"/></svg>` };
}
