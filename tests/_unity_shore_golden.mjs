// _unity_shore_golden.mjs — reference for the Unity port's ShoreField: env.js shoreFarField() run on the baked
// shore field (assets/baked/shore-field.png) decoded byte-exact (no canvas: the PNG is inflated and unfiltered here),
// plus a checksum of the decoded RGBA so the Unity test can confirm it decoded the same bytes.
// Run:  node --import ./unity/tools/stub/register.mjs tests/_unity_shore_golden.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { shoreFarField } from '../env.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// minimal PNG decoder: 8-bit RGBA, non-interlaced (what export_sim_dem.py writes)
function decodePng(buf) {
  let p = 8, w = 0, h = 0, idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error('not 8-bit RGBA non-interlaced'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), out = new Uint8Array(w * h * 4), bpp = 4, stride = w * 4;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[row + x - bpp] : 0, b = y > 0 ? out[row - stride + x] : 0, c = x >= bpp && y > 0 ? out[row - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[row + x] = v & 255;
    }
  }
  return { w, h, rgba: out };
}
const png = decodePng(readFileSync(path.join(root, 'assets/baked/shore-field.png')));
let sum = 0, hash = 7;
for (let i = 0; i < png.rgba.length; i++) { sum += png.rgba[i]; hash = (hash * 31 + png.rgba[i]) % 1000000007; }
const r = shoreFarField(png.rgba, png.w, 4, 4096);   // SHORE_FIELD.size (CdA)
const lines = [`# shore-field.png ${png.w}x${png.h} rgbaSum ${sum} rgbaHash ${hash}; shoreFarField m ${r.m} scale ${r.scale}; rows of hex bytes (row J = +z)`];
for (let J = 0; J < r.m; J++) lines.push(Buffer.from(r.data.subarray(J * r.m, (J + 1) * r.m)).toString('hex'));
writeFileSync(path.join(root, 'unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden/ShoreFar.txt'), lines.join('\n') + '\n');
console.log(lines[0]);
