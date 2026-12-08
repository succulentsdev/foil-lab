// _unity_wake_golden.mjs — reference trace of wakefield.js step() for the Unity port's WakeFieldStepper.
// Runs the real createWakeField against a recording renderer (every substep's render captures the sim uniforms) on a
// scripted scenario that WakeFieldParityTests.cs rebuilds exactly: varying frame steps, sources coming and going,
// a window that drifts and once jumps past half its width (a clear).
// Run:  node --import ./unity/tools/stub/register.mjs tests/_unity_wake_golden.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createWakeField } from '../wakefield.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden');
mkdirSync(outDir, { recursive: true });

let frame = 0, sub = 0, wake = null;
const steps = [];
const renderer = {
  capabilities: { isWebGL2: true, maxVertexTextures: 16 }, extensions: { has: () => true }, xr: null, autoClear: true,
  setRenderTarget() {}, getRenderTarget() { return null; }, clear() {}, getClearColor(c) { return c; }, getClearAlpha() { return 1; }, setClearColor() {},
  render() {
    const u = wake.material.uniforms, n = u.uSrcN.value, row = [frame, sub++, u.uShift.value.x, u.uShift.value.y, u.uTime.value, n];
    for (let i = 0; i < n; i++) { const a = u.uSrcA.value[i], b = u.uSrcB.value[i]; row.push(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w); }
    steps.push(row);
  },
};
wake = createWakeField(renderer, { N: 1024, W: 64 });
const pub = [];
for (frame = 0; frame < 60; frame++) {
  sub = 0;
  const dt = 1 / 60 + (frame % 7) * 0.004 - (frame === 20 ? 0.03 : 0);   // one frame shorter than a substep
  const cx = 0.37 * frame + (frame >= 40 ? 100 : 0), cz = -0.21 * frame;
  const n = 2 + (frame % 4), src = [];
  for (let i = 0; i < n; i++) src.push({ id: 'pSM' + i, x: cx + i * 0.8 + 0.05 * frame, z: cz - i * 0.3, r: 0.17, push: 24 * (0.5 + 0.1 * i), foam: 13.2, bub: 12, osc: 0.65 });
  wake.step(dt, cx, cz, src);
  const o = wake.uniforms.uWakeOrigin.value;
  pub.push([frame, o.x, o.y, sub]);
}
const num = (v) => String(v);
writeFileSync(path.join(outDir, 'WakeSteps.txt'), '# frame substep shiftX shiftY time n {srcA.xyzw srcB.xyzw}*n\n' + steps.map((r) => r.map(num).join(' ')).join('\n') + '\n');
writeFileSync(path.join(outDir, 'WakePublish.txt'), '# frame originX originZ substeps\n' + pub.map((r) => r.map(num).join(' ')).join('\n') + '\n');
console.log('wake golden:', steps.length, 'substeps over', pub.length, 'frames');
