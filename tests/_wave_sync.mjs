// look 40: wave model checks (threejs-spectral-ocean / threejs-water-optics contracts). Three.js-free.
// Run: node _wave_sync.mjs [spectrum]   (from the project root or tests/; spectrum = jonswap | gerstner4 | classic)
//  1. sea state: Hs, peak wavelength, crest-to-trough, slope variance vs Cox–Munk at 10 kt
//  2. CPU ↔ GPU parity: the shader's Gerstner formula (env.js waveDisp / waveHeightAt, fed by fillUniforms) against
//     waves.heightAt and sampleWaveSurface at random probes and times (max error < 1e-6 m)
//  3. physics in waves: the takeoff demo with J, Z and T at 10, 15 and 20 kt, calm and chop: no NaN, no capsize,
//     liftoff time, pitch range, ride variation in flight
import fs from 'node:fs';
const here = new URL('./', import.meta.url);
const root = fs.existsSync(new URL('waves.js', here)) ? here : new URL('../', here);
const Wv = await import(new URL('waves.js', root).href);
const P = await import(new URL('physics.js', root).href);
const { createDemo } = await import(new URL('demo.js', root).href);
const KT = 0.514444, D2R = Math.PI / 180;
const spectrum = process.argv[2] || Wv.WAVE_SPECTRUM;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// ---- 1. sea state ----
{
  const w = Wv.createWaves({ spectrum, mode: 'calm' });
  w.update(0.016, 10 * KT, -Math.PI / 2);
  for (let i = 0; i < 2000; i++) w.update(0.05, 10 * KT, -Math.PI / 2);   // settle the eased scales
  const act = w.comps.filter((c) => c.a > 1e-5);
  const hs = w.hs(), lamPeak = act.reduce((b, c) => (c.a > b.a ? c : b), act[0]).lam;
  let hmin = Infinity, hmax = -Infinity, sx = 0, sz = 0, n = 0;
  for (let i = 0; i < 4000; i++) {
    const x = (i * 7.31) % 300, z = (i * 3.17) % 300, t = i * 0.137;
    const h = w.heightAt(x, z, t); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    const e = 0.02, gx = (w.heightAt(x + e, z, t) - w.heightAt(x - e, z, t)) / (2 * e), gz = (w.heightAt(x, z + e, t) - w.heightAt(x, z - e, t)) / (2 * e);
    sx += gx * gx; sz += gz * gz; n++;
  }
  const mss = (sx + sz) / n, cox = 0.003 + 0.00512 * (10 * KT);
  console.log(`\n${spectrum}, calm, 10 kt: ${act.length} components, Hs ${hs.toFixed(3)} m, longest ${Math.max(...act.map((c) => c.lam)).toFixed(2)} m, most energetic ${lamPeak.toFixed(2)} m,`
    + ` crest-to-trough (sampled) ${(hmax - hmin).toFixed(3)} m, resolved mss ${mss.toFixed(4)} vs Cox–Munk ${cox.toFixed(4)} (the rest goes to shading roughness)`);
  ok(hs > 0.15 && hs < 0.45, `Hs ${hs.toFixed(3)} m is realistic 10 kt lake chop (0.15–0.45 m)`);
  ok(mss < cox * 1.25, `resolved slope variance does not exceed Cox–Munk (${mss.toFixed(4)} ≤ ${(cox * 1.25).toFixed(4)})`);
}

// ---- 2. CPU ↔ GPU parity ----
{
  const w = Wv.createWaves({ spectrum, mode: 'chop' });
  for (let i = 0; i < 400; i++) w.update(0.05, 12 * KT, -Math.PI / 2);
  const V4 = () => ({ x: 0, y: 0, z: 0, w: 0, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } });
  const A = Array.from({ length: Wv.NW }, V4), B = Array.from({ length: Wv.NW }, V4);
  w.fillUniforms(A, B);
  // env.js GLSL_WAVES waveDisp (spacing 0) and waveHeightAt, transcribed
  const gDisp = (px, pz, t) => { let dx = 0, dy = 0, dz = 0;
    for (let i = 0; i < Wv.NW; i++) { const a = A[i], b = B[i], th = a.z * (a.x * px + a.y * pz) - a.w * t + b.z, s = Math.sin(th), c = Math.cos(th);
      dx -= b.y * a.x * s; dz -= b.y * a.y * s; dy += b.x * c; } return [dx, dy, dz]; };
  const gH = (x, z, t) => { let px = x, pz = z, d = gDisp(px, pz, t); px = x - d[0]; pz = z - d[2]; d = gDisp(px, pz, t); px = x - d[0]; pz = z - d[2]; d = gDisp(px, pz, t); px = x - d[0]; pz = z - d[2]; return gDisp(px, pz, t)[1]; };
  let err = 0, errS = 0;
  for (let i = 0; i < 500; i++) {
    const x = Math.sin(i * 12.9) * 400, z = Math.cos(i * 7.7) * 400, t = i * 0.731;
    err = Math.max(err, Math.abs(gH(x, z, t) - w.heightAt(x, z, t)));
  }
  ok(err < 1e-6, `shader formula ↔ waves.heightAt: max |Δh| ${err.toExponential(2)} m over 500 probes`);
  if (spectrum === Wv.WAVE_SPECTRUM && typeof Wv.sampleWaveSurface === 'function') {
    const wc = Wv.createWaves({ spectrum, mode: 'calm' }); for (let i = 0; i < 2000; i++) wc.update(0.05, 10 * KT, -Math.PI / 2);
    for (let i = 0; i < 200; i++) { const x = i * 3.3, z = -i * 2.1, t = i * 0.41; errS = Math.max(errS, Math.abs(Wv.sampleWaveSurface(x, z, t, 10).height - wc.heightAt(x, z, t))); }
    ok(errS < 1e-6, `sampleWaveSurface ↔ the live sea (calm, 10 kt): max |Δh| ${errS.toExponential(2)} m`);
  }
}

// ---- 3. physics in waves ----
console.log('');
const rows = [];
for (const mode of ['calm', 'chop']) for (const kt of [10, 15, 20]) for (const foil of ['J', 'Z', 'T']) {
  const waves = Wv.createWaves({ spectrum, mode });
  const sim = P.createSim({ foil, waves });
  sim.setControls({ foil, tws: kt });
  let liftT = null, nan = false, pMax = 0, pMin = 0, rides = [];
  const demo = createDemo(sim, { onStage: (s) => { if (s.index === 2) liftT = sim.out.t; } });
  demo.start();
  const dt = 1 / 60;
  for (let tt = 0; tt < 60; tt += dt) {
    waves.update(dt, kt * KT, -Math.PI / 2);
    if (demo.playing) sim.advance(dt, demo.tick); else sim.advance(dt);
    const o = sim.out;
    if (![o.pitch, o.roll, o.ride, o.speedKt ?? 0].every(Number.isFinite)) { nan = true; break; }
    if (o.t > 25) { pMax = Math.max(pMax, o.pitch / D2R); pMin = Math.min(pMin, o.pitch / D2R); rides.push(o.ride); }
    if (o.capsized) break;
  }
  const o = sim.out, m = rides.reduce((s, x) => s + x, 0) / Math.max(rides.length, 1);
  const sd = Math.sqrt(rides.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(rides.length, 1));
  rows.push({ mode, kt, foil, nan, cap: !!o.capsized, liftT, pMin, pMax, rideMean: m, rideSd: sd, flight: o.flight });
  console.log(`  ${mode} ${String(kt).padStart(2)} kt ${foil}: ${nan ? 'NaN!' : o.capsized ? 'CAPSIZED' : 'upright '} liftoff ${liftT ? liftT.toFixed(1) + ' s' : '—'}`
    + `, pitch ${pMin.toFixed(1)}..${pMax.toFixed(1)}°, ride ${(m * 100).toFixed(0)} ± ${(sd * 100).toFixed(1)} cm, flight ${(o.flight ?? 0).toFixed(2)}`);
}
ok(!rows.some((r) => r.nan), 'no NaN anywhere');
const caps = rows.filter((r) => r.cap);
ok(caps.length === 0, `no capsizes in the demo (${caps.map((r) => `${r.mode} ${r.kt} kt ${r.foil}`).join(', ') || 'none'})`);
ok(rows.every((r) => r.pMax - r.pMin < 20), `pitch range in the last 35 s under 20° everywhere (worst ${Math.max(...rows.map((r) => r.pMax - r.pMin)).toFixed(1)}°)`);
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
if (fails) process.exitCode = 1;
