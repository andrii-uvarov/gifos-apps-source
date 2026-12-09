/* Pack and unpack a GifOS app GIF. The byte layout is the one in
 * https://gifos.app/llms.txt (application extension GIFOS1.0 / GOS, raw deflate).
 * The icon is drawn here: a 64×64 sticker, transparent background, a few frames.
 */
'use strict';
const zlib = require('zlib');

function packGifos(gifBytes, files) {
  const archive = { v: 1, files: {} };
  for (const [p, v] of Object.entries(files)) {
    const buf = Buffer.isBuffer(v) ? v : Buffer.from(String(v));
    archive.files[p] = buf.toString('base64');
  }
  const raw = zlib.deflateRawSync(Buffer.from(JSON.stringify(archive)), { level: 9 });
  const payload = Buffer.concat([Buffer.from([1]), raw]);
  const parts = [Buffer.from('\x21\xff\x0bGIFOS1.0GOS', 'binary')];
  for (let i = 0; i < payload.length; i += 255) {
    const chunk = payload.subarray(i, i + 255);
    parts.push(Buffer.from([chunk.length]), chunk);
  }
  parts.push(Buffer.from([0]));
  const block = Buffer.concat(parts);
  const end = gifBytes.length - (gifBytes[gifBytes.length - 1] === 0x3b ? 1 : 0);
  return Buffer.concat([gifBytes.subarray(0, end), block, Buffer.from([0x3b])]);
}

function unpackGifos(gifBytes) {
  const buf = Buffer.isBuffer(gifBytes) ? gifBytes : Buffer.from(gifBytes);
  const marker = Buffer.from('\x21\xff\x0bGIFOS1.0GOS', 'binary');
  const i = buf.indexOf(marker);
  if (i < 0) return null;
  let j = i + marker.length;
  const chunks = [];
  while (j < buf.length && buf[j] !== 0) {
    const n = buf[j];
    chunks.push(buf.subarray(j + 1, j + 1 + n));
    j += 1 + n;
  }
  const payload = Buffer.concat(chunks);
  if (payload[0] !== 1) throw new Error('Unsupported GifOS payload');
  const archive = JSON.parse(zlib.inflateRawSync(payload.subarray(1)).toString('utf8'));
  const files = {};
  for (const [p, b64] of Object.entries(archive.files || {})) files[p] = Buffer.from(b64, 'base64');
  const host = Buffer.concat([buf.subarray(0, i), buf.subarray(j + 1)]);
  return { files, host, version: archive.v };
}

// ---- GIF89a, global palette, LZW. Palette index 0 is transparent. ----
function lzwEncode(indices, minCodeSize) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  let dict = new Map();
  const reset = () => { dict = new Map(); codeSize = minCodeSize + 1; next = eoi + 1; };
  const bytes = [];
  let acc = 0, nbits = 0;
  const write = (code) => {
    acc |= code << nbits;
    nbits += codeSize;
    while (nbits >= 8) { bytes.push(acc & 255); acc >>= 8; nbits -= 8; }
  };
  reset();
  write(clear);
  if (!indices.length) { write(eoi); if (nbits) bytes.push(acc & 255); return Buffer.from(bytes); }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = prefix + ',' + k;
    if (dict.has(key)) prefix = dict.get(key);
    else {
      write(prefix);
      dict.set(key, next);
      next++;
      if (next === (1 << codeSize) && codeSize < 12) codeSize++;
      if (next === 4096) { write(clear); reset(); }
      prefix = k;
    }
  }
  write(prefix);
  write(eoi);
  if (nbits) bytes.push(acc & 255);
  return Buffer.from(bytes);
}

function lzwDecode(bytes, minCodeSize, pixelCount) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  let dict = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict[i] = [i];
    codeSize = minCodeSize + 1;
    next = eoi + 1;
  };
  reset();
  let acc = 0, nbits = 0, bi = 0;
  const read = () => {
    while (nbits < codeSize) {
      if (bi >= bytes.length) return null;
      acc |= bytes[bi++] << nbits;
      nbits += 8;
    }
    const code = acc & ((1 << codeSize) - 1);
    acc >>= codeSize;
    nbits -= codeSize;
    return code;
  };
  const out = [];
  let prev = null;
  for (;;) {
    const code = read();
    if (code == null || code === eoi) break;
    if (code === clear) { reset(); prev = null; continue; }
    let entry;
    if (code < dict.length) entry = dict[code];
    else if (code === next && prev) entry = prev.concat(prev[0]);
    else break;
    for (let i = 0; i < entry.length && out.length < pixelCount; i++) out.push(entry[i]);
    if (prev && next < 4096) {
      dict[next++] = prev.concat(entry[0]);
      if (next === (1 << codeSize) && codeSize < 12) codeSize++;
    }
    prev = entry;
    if (out.length >= pixelCount) break;
  }
  return out;
}

function subBlocks(data) {
  const parts = [];
  for (let i = 0; i < data.length; i += 255) {
    const chunk = data.subarray(i, Math.min(data.length, i + 255));
    parts.push(Buffer.from([chunk.length]), chunk);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

/** frames: array of { indices: Uint8Array, delayCs }. palette: [[r,g,b], ...] index 0 transparent. */
function encodeGif(width, height, palette, frames) {
  const nColors = palette.length;
  let sizeBits = 0;
  while ((1 << (sizeBits + 1)) < nColors) sizeBits++;
  const tableLen = 1 << (sizeBits + 1);
  const packed = 0x80 | ((sizeBits & 7) << 4) | (sizeBits & 7);
  const gct = Buffer.alloc(tableLen * 3);
  palette.forEach((c, i) => { gct[i * 3] = c[0]; gct[i * 3 + 1] = c[1]; gct[i * 3 + 2] = c[2]; });
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0);
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = packed; header[11] = 0; header[12] = 0;
  const loop = Buffer.from('!\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00', 'binary');
  const parts = [header, gct, loop];
  const minCodeSize = Math.max(2, sizeBits + 1);
  for (const frame of frames) {
    const gce = Buffer.from([0x21, 0xf9, 0x04, 0x09, frame.delayCs & 255, (frame.delayCs >> 8) & 255, 0x00, 0x00]);
    const img = Buffer.alloc(10);
    img[0] = 0x2c;
    img.writeUInt16LE(0, 1); img.writeUInt16LE(0, 3);
    img.writeUInt16LE(width, 5); img.writeUInt16LE(height, 7);
    img[9] = 0;
    const lzw = lzwEncode(frame.indices, minCodeSize);
    parts.push(gce, img, Buffer.from([minCodeSize]), subBlocks(lzw));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function decodeGifFrame(gif, which) {
  // Enough of a reader to check the icon we just wrote: one global palette, no local tables.
  if (gif.toString('ascii', 0, 6) !== 'GIF89a') throw new Error('not a GIF89a');
  const width = gif.readUInt16LE(6), height = gif.readUInt16LE(8);
  const packed = gif[10];
  if (!(packed & 0x80)) throw new Error('no global color table');
  const tableLen = 1 << ((packed & 7) + 1);
  let i = 13 + tableLen * 3;
  let frame = 0;
  let indices = null;
  while (i < gif.length) {
    if (gif[i] === 0x3b) break;
    if (gif[i] === 0x21) {
      const label = gif[i + 1];
      if (label === 0xf9) { i += 8; continue; }
      i += 2;
      const blockSize = gif[i]; i += 1 + blockSize;
      while (gif[i] !== 0) i += 1 + gif[i];
      i += 1;
      continue;
    }
    if (gif[i] === 0x2c) {
      const w = gif.readUInt16LE(i + 5), h = gif.readUInt16LE(i + 7);
      i += 10;
      const minCodeSize = gif[i]; i += 1;
      const chunks = [];
      while (gif[i] !== 0) { const n = gif[i]; chunks.push(gif.subarray(i + 1, i + 1 + n)); i += 1 + n; }
      i += 1;
      const pixels = lzwDecode(Buffer.concat(chunks), minCodeSize, w * h);
      if (frame === which) indices = pixels;
      frame++;
      continue;
    }
    throw new Error('bad GIF block at ' + i);
  }
  return { width, height, frames: frame, indices };
}

const PALETTE = [
  [0, 0, 0],       // 0 transparent
  [20, 48, 34],    // 1 outline
  [31, 95, 63],    // 2 green
  [151, 211, 138], // 3 leaf
  [244, 247, 242], // 4 card
  [47, 125, 85],   // 5 mid
];

function plot(buf, x, y, c) {
  if (x < 1 || y < 1 || x >= 63 || y >= 63) return;
  buf[y * 64 + x] = c;
}
function disc(buf, cx, cy, r, c) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) plot(buf, cx + x, cy + y, c);
}
function strokeDisc(buf, cx, cy, r, c) {
  for (let y = -r - 1; y <= r + 1; y++) for (let x = -r - 1; x <= r + 1; x++) {
    const d = x * x + y * y;
    if (d <= (r + 1) * (r + 1) && d >= (r - 1) * (r - 1)) plot(buf, cx + x, cy + y, c);
  }
}

/** Four-frame sprout sticker. Grows a little, then rests. */
function iconGif() {
  const frames = [];
  for (let f = 0; f < 4; f++) {
    const buf = new Uint8Array(64 * 64);
    disc(buf, 32, 40, 16, 4);
    strokeDisc(buf, 32, 40, 16, 1);
    const h = 8 + f;
    for (let y = 0; y < h; y++) { plot(buf, 32, 40 - y, 2); plot(buf, 31, 40 - y, 2); }
    disc(buf, 26, 40 - h + 2, 4, 3);
    disc(buf, 38, 40 - h + 1, 4, 3);
    strokeDisc(buf, 26, 40 - h + 2, 4, 1);
    strokeDisc(buf, 38, 40 - h + 1, 4, 1);
    disc(buf, 32, 40 - h - 1, 2, 5);
    frames.push({ indices: buf, delayCs: f === 3 ? 40 : 14 });
  }
  return encodeGif(64, 64, PALETTE, frames);
}

module.exports = { packGifos, unpackGifos, encodeGif, decodeGifFrame, lzwEncode, lzwDecode, iconGif, PALETTE };
