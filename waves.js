// Shared lake-wave model: one source of truth for the water shader (env.js) and the physics
// (physics.js), so the boat rides exactly the waves you see.
// World frame: +y up, lake level y = 0. Each component is a Gerstner wave
//   surface point p0 -> p0 + (-ha·dir·sinθ, a·cosθ),  θ = k·(dir·p0) − ωt + φ
// No three.js dependency (runs in node).
//
// Modes
//   calm  — light breeze ripple and a low swell of chop (the old default, about half height)
//   chop  — fetch-limited wind sea for 10–15 kt across Lake Coeur d'Alene:
//           Hs ≈ 0.3–0.4 m, peak period ≈ 2 s (wavelength ≈ 6.5 m), short-crested, steep.
//           (JONSWAP fetch-limited estimate: U10 ≈ 6.5–7.7 m/s over 5–8 km of open water.)

export const NW = 14;   // look 40: 14 shader / physics slots (the JONSWAP sea uses all 14; classic 10, gerstner4 4 + 6)
const G = 9.81, D2R = Math.PI / 180, KT = 0.514444;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Components share wavelength, direction and phase between modes; only the amplitudes change,
// so switching modes swells or settles the sea smoothly instead of reshuffling it.
// [wavelength m, direction offset from the wind (deg), phase, calm amp m @14 kt, chop amp m @12.5 kt]
const COMP = [
  [9.0, 0, 0.0, 0.010, 0.045], [6.5, -12, 2.3, 0.012, 0.075], [5.2, 22, 1.7, 0.012, 0.060],
  [4.0, -30, 4.2, 0.012, 0.045], [3.1, 40, 0.9, 0.011, 0.035], [2.4, -50, 2.9, 0.010, 0.025],
  [1.7, 15, 5.1, 0.008, 0.016], [1.2, 65, 3.3, 0.005, 0.010], [0.8, -70, 0.4, 0.003, 0.006],
  [0.5, 30, 1.1, 0.002, 0.004],
];
const REF_CALM = 14 * KT, REF_CHOP = 12.5 * KT;

// ---- look 36 (Grant): Lake Coeur d'Alene 10 kt NW wind chop, the default sea --------------------------------------
// Four short, crisp freshwater chop waves from the NW (primary normalize(0.71, 0.71), spread ±22°).
// [wavelength m, steepness Q, amplitude m at 10 kt, direction (x, z)]. Amplitude × chopScale(wind), which is 1.0 at
// 10 kt (0.38 at 4 kt, 2.0 at 20 kt): Σa ≈ 0.17 m, crest to trough ≈ 0.25–0.35 m at 10 kt. Faded to 0 where the water
// is under 1.8 m deep. Steepness is Gerstner Q: horizontal amplitude = Q / k × the same scale, Σk·ha held ≤ 0.85.
// (look 35 had four ocean swells, 28 / 17 / 9.5 / 4.8 m.) `?waves=classic` restores the 10-component calm / chop sea.
export const WAVES = [
  { wavelength: 5.2, steepness: 0.16, amplitude: 0.075, dir: [0.71, 0.71] },
  { wavelength: 3.4, steepness: 0.14, amplitude: 0.048, dir: [0.86, 0.51] },
  { wavelength: 2.1, steepness: 0.12, amplitude: 0.028, dir: [0.52, 0.85] },
  { wavelength: 1.3, steepness: 0.10, amplitude: 0.015, dir: [0.78, 0.62] },
];
// look 36: what the boat feels of each chop component. A 4.3 m hull and 1 m foils average out waves much shorter than
// themselves, so the physics (heightAt / velocityAt with phys = true) sees each gerstner4 component × 1 / (1 + (PHYS_L / λ)²):
// 5.2 m × 0.80, 3.4 m × 0.63, 2.1 m × 0.39, 1.3 m × 0.20. The drawn water and sampleWaveSurface are unfiltered.
export const PHYS_L = 2.6;
export const physResponse = (lambda) => 1 / (1 + (PHYS_L / lambda) * (PHYS_L / lambda));
export const SHALLOW_FADE = 0.5;   // m of water depth: waves fade to 0 inside it (look 36: 0.5, short chop runs onto the shelf; look 35: 1.8)
export const windFactorOf = (knots) => clamp((knots - 4) / 16, 0, 1);
// look 36: the chop's wind scale, mix(0.25, 1.35, windFactor) normalised so 10 kt = 1.0
const CHOP_REF = 0.25 + 1.1 * clamp((10 - 4) / 16, 0, 1);
export const chopScale = (knots) => (0.25 + 1.1 * windFactorOf(knots)) / CHOP_REF;
export const depthFadeOf = (depth) => { const t = clamp(depth / SHALLOW_FADE, 0, 1); return t * t * (3 - 2 * t); };
const SPEC = (() => {
  try {
    const q = (globalThis.location && (globalThis.location.search + globalThis.location.hash)) || '';
    if (/[?&#]waves=classic\b/.test(q)) return 'classic';
    if (/[?&#]waves=gerstner4\b/.test(q)) return 'gerstner4';   // look 36's four hand-placed waves
  } catch (e) { /* node */ }
  return 'jonswap';
})();

// ---- look 40 (threejs-spectral-ocean): a JONSWAP-sampled directional sea, the default -----------------------------
// Fetch-limited JONSWAP at 10 kt over ~8 km of NW fetch (α = 0.076·X^−0.22, ωp = 22·(g/U)·X^−0.33, γ 3.3, σ 0.07 / 0.09):
// peak ω 3.0 rad/s, Tp 2.1 s, λp 6.85 m, Hs 0.276 m for the whole spectrum. Sampled into 14 log-spaced wavelength bins
// (10 → 0.8 m), one directional Gerstner wave per bin carrying the bin's energy (a = √(2·S(ω)·Δω)): Hs 0.268 m, slope
// variance 0.013 (Cox–Munk at 10 kt: 0.029; the unresolved rest is the shader's detail normals / glint roughness).
// Directions drawn from the frequency-dependent cos^(2s) spreading lobe (s ≤ 10 at the peak, broader away from it)
// around the NW wind, phases from a fixed seed: no two crests line up, no repeating tile, deterministic. Chop mode
// multiplies the amplitudes by chopGain; chopScale(wind) scales them with the wind as before (1.0 at 10 kt).
// Shader (fillUniforms), physics (heightAt / velocityAt, phys = true filtered by physResponse) and sampleWaveSurface all
// evaluate this one list: the boat rides exactly the waves you see.
export const SEA = Object.freeze({
  windKt: 10,          // reference wind for the spectrum (amplitudes then follow chopScale)
  fetchKm: 8,          // NW fetch across the lake
  gamma: 3.3,          // JONSWAP peak enhancement
  dir: [0.71, 0.71],   // mean travel direction (the NW wind, as look 36)
  lamMax: 10,          // m: longest sampled wavelength
  lamMin: 0.8,         // m: shortest (shorter chop lives in the shader's detail normals)
  seed: 40,            // fixed seed: directions and phases
  sMax: 10,            // spreading exponent at the peak (cos^(2s)); broader off-peak
  choppiness: 1.0,     // Gerstner horizontal amplitude = choppiness × a
  maxKH: 0.7,          // Σ k·ha cap: crests sharpen, never loop
  chopGain: 1.35,      // Chop mode amplitude gain over Calm
});
function jonswapSea(S = SEA) {
  const U = S.windKt * KT, F = S.fetchKm * 1000, X = Math.min(G * F / (U * U), 2.17e4);
  const alpha = 0.076 * Math.pow(X, -0.22), wp = 22 * (G / U) * Math.pow(X, -0.33);
  const Sw = (w) => { if (w <= 0) return 0; const sg = w <= wp ? 0.07 : 0.09, r = Math.exp(-((w - wp) ** 2) / (2 * sg * sg * wp * wp));
    return alpha * G * G / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * Math.pow(S.gamma, r); };
  let seed = S.seed >>> 0;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const om = (l) => Math.sqrt(2 * Math.PI * G / l), w0 = om(S.lamMax), w1 = om(S.lamMin), base = Math.atan2(S.dir[1], S.dir[0]);
  const out = [];
  for (let i = 0; i < NW; i++) {
    const a0 = w0 * Math.pow(w1 / w0, i / NW), a1 = w0 * Math.pow(w1 / w0, (i + 1) / NW), wc = Math.sqrt(a0 * a1);
    let e = 0; const dw = (a1 - a0) / 200; for (let j = 0; j < 200; j++) e += Sw(a0 + (j + 0.5) * dw) * dw;
    const k = wc * wc / G, lam = 2 * Math.PI / k;
    // direction: inverse CDF of cos^(2s)(Δθ/2) on a 721-point table, s from the frequency (sharpest at the peak)
    const sx = Math.max(1, wc <= wp ? S.sMax * Math.pow(wc / wp, 5) : S.sMax * Math.pow(wc / wp, -2.5));
    const tab = [], M = 721; let acc = 0;
    for (let j = 0; j < M; j++) { const th = -Math.PI + 2 * Math.PI * j / (M - 1); acc += Math.pow(Math.abs(Math.cos(th / 2)), 2 * sx); tab.push(acc); }
    const u = ((i * 0.618034 + rnd() * 0.35) % 1) * acc;   // stratified + jittered, so successive bins land on both sides
    let j = 0; while (j < M - 1 && tab[j] < u) j++;
    const ang = base - Math.PI + 2 * Math.PI * j / (M - 1);
    out.push({ lam, k, om: Math.sqrt(G * k), dx: Math.cos(ang), dz: Math.sin(ang), a: Math.sqrt(2 * e), ph: rnd() * 2 * Math.PI, spread: sx });
  }
  return out;
}
export const JONSWAP_SEA = Object.freeze(jonswapSea().map((c) => Object.freeze(c)));
export const WAVE_SPECTRUM = SPEC;
// Stateless: the same equations as createWaves('gerstner4') at wind `windSpeed` knots (depth m, default deep water).
// → { height, normal: [x, y, z], orbitalVelocity: [x, y, z] } at world (x, z), time s
export function sampleWaveSurface(x, z, time, windSpeed = 10, depth = Infinity) {
  const sc = chopScale(windSpeed) * depthFadeOf(depth);
  let ws;
  if (SPEC === 'jonswap') {   // look 40: Calm mode's live sea at this wind (the same list, scale and Σk·ha cap)
    ws = JONSWAP_SEA.map((c) => ({ k: c.k, om: c.om, dx: c.dx, dz: c.dz, ph: c.ph, a: c.a * sc, ha: SEA.choppiness * c.a * sc }));
    const kh0 = ws.reduce((s, w) => s + w.k * w.ha, 0); if (kh0 > SEA.maxKH) for (const w of ws) w.ha *= SEA.maxKH / kh0;
  } else {
    ws = WAVES.map((w) => {
      const k = 2 * Math.PI / w.wavelength, n = Math.hypot(w.dir[0], w.dir[1]) || 1;
      return { k, om: Math.sqrt(G * k), dx: w.dir[0] / n, dz: w.dir[1] / n, ph: 0, a: w.amplitude * sc, ha: w.steepness / k * sc };
    });
    const kh = ws.reduce((s, w) => s + w.k * w.ha, 0), hk = kh > 0.85 ? 0.85 / kh : 1;
    for (const w of ws) w.ha *= hk;
  }
  const disp = (px, pz) => { let dx = 0, dy = 0, dz = 0;
    for (const w of ws) { const th = w.k * (w.dx * px + w.dz * pz) - w.om * time + w.ph, s = Math.sin(th), c = Math.cos(th);
      dx -= w.ha * w.dx * s; dz -= w.ha * w.dz * s; dy += w.a * c; }
    return [dx, dy, dz]; };
  const hAt = (qx, qz) => { let px = qx, pz = qz, d; for (let i = 0; i < 3; i++) { d = disp(px, pz); px = qx - d[0]; pz = qz - d[2]; } return disp(px, pz)[1]; };
  const height = hAt(x, z), e = 0.1;
  const gx = (hAt(x + e, z) - hAt(x - e, z)) / (2 * e), gz = (hAt(x, z + e) - hAt(x, z - e)) / (2 * e), il = 1 / Math.hypot(gx, 1, gz);
  let vx = 0, vy = 0, vz = 0;
  for (const w of ws) { const th = w.k * (w.dx * x + w.dz * z) - w.om * time + w.ph, ee = w.a * w.om * Math.exp(w.k * Math.min(0, height));
    vx += ee * Math.cos(th) * w.dx; vz += ee * Math.cos(th) * w.dz; vy += ee * Math.sin(th); }
  return { height, normal: [-gx * il, il, -gz * il], orbitalVelocity: [vx, vy, vz] };
}

export function createWaves(opts = {}) {
  const spectrum = opts.spectrum || SPEC;
  const JS = spectrum === 'jonswap';   // look 40
  const G4 = spectrum === 'gerstner4' || JS;   // the same physics coupling as look 35/36 (filtered view, physicsSync)
  // look 35/36: slots 0–3 hold Grant's four NW chop waves, 4–9 the classic short chop components ('chop' mode only)
  const W = JS ? JONSWAP_SEA.map((c) => ({ lam: c.lam, k: c.k, om: c.om, off: 0, ph: c.ph, dx: c.dx, dz: c.dz, a: 0, ha: 0, js: c, fixed: true, pf: physResponse(c.lam) }))
    : COMP.concat(Array.from({ length: Math.max(0, NW - COMP.length) }, () => [1, 0, 0, 0, 0])).map(([lam, off, ph], i) => {
    if (i >= COMP.length) return { lam: 1, k: 2 * Math.PI, om: Math.sqrt(G * 2 * Math.PI), off: 0, ph: 0, dx: 1, dz: 0, a: 0, ha: 0, fixed: true, empty: true, pf: 1 };   // unused slot
    if (G4 && i < WAVES.length) {
      const g = WAVES[i], k = 2 * Math.PI / g.wavelength, n = Math.hypot(g.dir[0], g.dir[1]) || 1;
      return { lam: g.wavelength, k, om: Math.sqrt(G * k), off: 0, ph: 0, dx: g.dir[0] / n, dz: g.dir[1] / n, a: 0, ha: 0, g4: g, fixed: true, pf: physResponse(g.wavelength) };
    }
    const k = 2 * Math.PI / lam;
    return { lam, k, om: Math.sqrt(G * k), off: off * D2R, ph, dx: 1, dz: 0, a: 0, ha: 0, pf: G4 ? physResponse(lam) : 1 };
  });
  let depthFn = typeof opts.depthAt === 'function' ? opts.depthAt : null;   // look 35: water depth (m) at world (x, z)
  const st = {
    mode: opts.mode === 'chop' ? 'chop' : 'calm',
    mix: opts.mode === 'chop' ? 1 : 0,           // 0 calm .. 1 chop (eased)
    scaleCalm: 1, scaleChop: 1, base: -Math.PI / 2, init: false,
    windKt: 10, g4Scale: chopScale(10),   // look 35 / 36
  };
  const active = [];                             // components with non-zero amplitude
  function rebuild() {
    const m = st.mix;
    active.length = 0;
    let kh = 0;
    if (JS) {   // look 40: the JONSWAP sea × wind scale × (Chop mode gain, eased in)
      const g = st.g4Scale * (1 + (SEA.chopGain - 1) * m);
      for (const w of W) { w.a = w.js.a * g; w.ha = SEA.choppiness * w.js.a * g; kh += w.k * w.ha; if (w.a > 1e-5) active.push(w); }
      if (kh > SEA.maxKH) { const f = SEA.maxKH / kh; for (const w of active) w.ha *= f; }
      return;
    }
    for (let i = 0; i < NW; i++) {
      const w = W[i], c = COMP[i];
      if (w.empty) continue;
      if (w.fixed) {   // look 36: Grant's NW chop, scaled by the wind
        w.a = w.g4.amplitude * st.g4Scale; w.ha = w.g4.steepness / w.k * st.g4Scale; kh += w.k * w.ha;
        if (w.a > 1e-5) active.push(w);
        continue;
      }
      if (G4 && c[0] > 5.5) { w.a = 0; w.ha = 0; continue; }   // look 35: the long classic components give way to the swell
      w.a = G4 ? c[4] * m * st.scaleChop * 0.4 : c[3] * (1 - m) * st.scaleCalm + c[4] * m * st.scaleChop;
      const ang = st.base + w.off;
      w.dx = Math.cos(ang); w.dz = Math.sin(ang);
      // horizontal (Gerstner) amplitude: sharper crests in chop, never looping
      w.ha = Math.min((1.0 + 0.3 * m) * w.a, 0.09 / w.k);
      if (w.a > 1e-5) active.push(w);
      if (G4) kh += w.k * w.ha;
    }
    if (G4 && kh > 0.85) { const f = 0.85 / kh; for (const w of active) w.ha *= f; }   // crests sharpen, never loop
  }
  rebuild();

  // dt s, tws m/s, travel = world angle (atan2(z, x)) the wind blows TOWARD
  function update(dt, tws = 14 * KT, travel = -Math.PI / 2) {
    const target = st.mode === 'chop' ? 1 : 0;
    const am = st.amp ?? 1;   // water preset height multiplier (setAmpScale)
    const sc = am * 0.6 * clamp(Math.pow(tws / REF_CALM, 1.5), 0.15, 2.0);      // calm: Hs ≈ 5 cm at 14 kt
    const sh = am * clamp(Math.pow(tws / REF_CHOP, 1.6), 0.55, 1.45);           // chop: 10 kt ≈ 0.7, 15 kt ≈ 1.35
    if (!st.init) { st.scaleCalm = sc; st.scaleChop = sh; st.base = travel; st.init = true; }
    const k = 1 - Math.exp(-dt / 2.5);
    st.scaleCalm += (sc - st.scaleCalm) * k;
    st.scaleChop += (sh - st.scaleChop) * k;
    st.mix += (target - st.mix) * (1 - Math.exp(-dt / 3.0));
    if (Math.abs(st.mix - target) < 1e-3) st.mix = target;
    let d = travel - st.base; d = Math.atan2(Math.sin(d), Math.cos(d));
    st.base += d * (1 - Math.exp(-dt / 6));
    st.windKt = tws / KT;
    const g4t = am * chopScale(st.windKt);   // look 36: 1.0 at 10 kt
    st.g4Scale = st.init2 ? st.g4Scale + (g4t - st.g4Scale) * k : g4t; st.init2 = true;
    rebuild();
  }
  function setMode(mode) { st.mode = mode === 'chop' ? 'chop' : 'calm'; }
  function setAmpScale(m) { st.amp = clamp(+m || 0, 0, 4); }

  // Gerstner displacement of undisplaced point (px, pz)
  const _d = { x: 0, y: 0, z: 0 };
  function disp(px, pz, t, out = _d, phys = false) {
    let dx = 0, dy = 0, dz = 0;
    for (let i = 0; i < active.length; i++) {
      const w = active[i], f = phys ? w.pf : 1;
      const th = w.k * (w.dx * px + w.dz * pz) - w.om * t + w.ph;
      const s = Math.sin(th), c = Math.cos(th);
      dx -= w.ha * f * w.dx * s; dz -= w.ha * f * w.dz * s; dy += w.a * f * c;
    }
    out.x = dx; out.y = dy; out.z = dz; return out;
  }
  // surface height at world (x, z): invert the horizontal displacement (3 fixed-point steps)
  // look 35: 0 in water under SHALLOW_FADE m deep (depthAt), 1 in deep water (no depth function: 1)
  function fadeAt(x, z) { if (!depthFn) return 1; const d = depthFn(x, z); return Number.isFinite(d) ? depthFadeOf(d) : 1; }
  // look 36: phys = true → the boat's filtered view (physResponse per component)
  function heightAt(x, z, t, phys = false) {
    if (!active.length) return 0;
    const f = fadeAt(x, z); if (f <= 0) return 0;
    let px = x, pz = z;
    for (let i = 0; i < 3; i++) { disp(px, pz, t, _d, phys); px = x - _d.x * f; pz = z - _d.z * f; }
    return disp(px, pz, t, _d, phys).y * f;
  }
  // water particle velocity at world (x, y, z) (linear theory, decays as e^{k·y} below the mean level)
  function velocityAt(x, y, z, t, out = [0, 0, 0], phys = false) {
    let vx = 0, vy = 0, vz = 0;
    const f = fadeAt(x, z);
    const yy = Math.min(0, y);
    for (let i = 0; i < active.length; i++) {
      const w = active[i];
      const th = w.k * (w.dx * x + w.dz * z) - w.om * t + w.ph;
      const e = w.a * (phys ? w.pf : 1) * w.om * Math.exp(w.k * yy);
      const c = Math.cos(th), s = Math.sin(th);
      vx += e * c * w.dx; vz += e * c * w.dz; vy += e * s;
    }
    out[0] = vx * f; out[1] = vy * f; out[2] = vz * f; return out;
  }
  // look 35: { height, normal, orbitalVelocity } from this live sea (the physics and the shader both use it)
  function sample(x, z, t) {
    const h = heightAt(x, z, t), e = 0.1;
    const gx = (heightAt(x + e, z, t) - heightAt(x - e, z, t)) / (2 * e), gz = (heightAt(x, z + e, t) - heightAt(x, z - e, t)) / (2 * e), il = 1 / Math.hypot(gx, 1, gz);
    return { height: h, normal: [-gx * il, il, -gz * il], orbitalVelocity: velocityAt(x, h, z, t, [0, 0, 0]) };
  }
  function setDepthFn(fn) { depthFn = typeof fn === 'function' ? fn : null; }
  // sum of amplitudes (crest height estimate) and significant height
  function crest() { let c = 0; for (const w of active) c += w.a; return c; }
  function hs() { let s = 0; for (const w of active) s += w.a * w.a; return 4 * Math.sqrt(s / 2); }
  // fill shader uniforms: A = (dir.x, dir.z, k, omega), B = (amp, horizontal amp, phase, wavelength)
  function fillUniforms(A, B) {
    for (let i = 0; i < NW; i++) {
      const w = W[i];
      A[i].set(w.dx, w.dz, w.k, w.om);
      B[i].set(w.a, w.ha, w.ph, w.lam);
    }
  }

  // scaling rule: the boat's spatial filter follows its length (PHYS_L ≈ 0.6 × LOA; physics.js calls this per class):
  // an AC75 (≈13.7 m) slices through the short chop, an ILCA (≈2.5 m) feels every wave
  function setPhysLength(L) {
    if (!G4 || !(L > 0)) return;
    for (const w of W) if (!w.empty) w.pf = 1 / (1 + (L / w.lam) * (L / w.lam));
  }

  return {
    NW, comps: W, update, setMode, setAmpScale, heightAt, velocityAt, disp, crest, hs, fillUniforms, sample, setDepthFn, spectrum, setPhysLength,
    physicsSync: G4,   // look 35: physics.js blends 42 % orbital flow and damps crest re-entry (classic: off)
    get mode() { return st.mode; }, get mix() { return st.mix; }, get base() { return st.base; },
  };
}
