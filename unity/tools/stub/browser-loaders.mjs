// browser-loaders.mjs — the browser APIs terrain.js's load path uses, on file: URLs, for the Node bakes: fetch, and
// createImageBitmap + OffscreenCanvas decoding PNGs byte-exact (what a canvas returns for opaque 8-bit RGB with
// colorSpaceConversion 'none'). Import it before terrain.js.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
export function decodePng(buf) { // 8-bit RGB / RGBA, non-interlaced -> RGBA (A = 255 for RGB)
  let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) {
    const n = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12] !== 0 || (ct !== 2 && ct !== 6)) throw new Error('decodePng: need 8-bit RGB(A), non-interlaced'); }
    else if (t === 'IDAT') idat.push(d);
    else if (t === 'IEND') break;
    p += 12 + n;
  }
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8ClampedArray(w * h * 4), cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = raw[s + i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2]; out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255; }
    prev.set(cur);
  }
  return { w, h, rgba: out };
}
const netFetch = globalThis.fetch;
globalThis.fetch = async (u) => {
  const url = new URL(String(u));
  if (url.protocol !== 'file:') return netFetch(u);
  try { return new Response(readFileSync(url)); } catch (e) { return new Response(null, { status: 404 }); }
};
globalThis.createImageBitmap = async (blob) => { const im = decodePng(Buffer.from(await blob.arrayBuffer())); return { width: im.w, height: im.h, _im: im, close() {} }; };
globalThis.OffscreenCanvas = class {
  constructor(w, h) { this.width = w; this.height = h; }
  getContext() { const cv = this; return { drawImage(b) { cv._im = b._im; }, getImageData(x, y, w, h) { return { width: w, height: h, data: cv._im.rgba }; } }; }
};

