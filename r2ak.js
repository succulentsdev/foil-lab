// r2ak.js — Race to Alaska level (?lake=r2ak): Port Townsend → Victoria → Seymour Narrows → Bella Bella → Ketchikan,
// compressed into one channel (areas.js AREAS.r2ak.race.gates, terrain from tools/bake_area_dem.py r2ak).
//
// export createRace(scene, { gates, toast(text, opts), doc, tag }) ->   tag: HUD name for other areas' races (best time kept per tag)
//   { group, startPose(), update(pos, shift, t), show(on), dispose }
// Gates are in the terrain's UNSLID frame (world m); update() takes the boat's world position and terrain.shift
// (world = unslid + shift, as buoys/landmarks). Sailing through the start gate (re)starts the clock; the other
// gates count only in order. A beam of light marks the next gate. Visual + timing only: no physics.
import * as THREE from 'three';
import { WORLD_SCALE } from './world.js';

const HALF = 46;          // gate half-width (world m); passing within HALF + 12 of the centre counts
const POLE = 9;           // pylon height
const BEST_KEY = 'foillab.r2ak.best';
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const LABEL = { start: 'START', stage: 'STAGE 1', waypoint: 'WAYPOINT', finish: 'FINISH' };

function banner(doc, text, sub) {
  if (!doc) return null;
  const c = doc.createElement('canvas'); c.width = 1024; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#14202b'; g.fillRect(0, 0, 1024, 64);
  g.fillStyle = '#ff7a1a'; g.fillRect(0, 0, 1024, 6); g.fillRect(0, 58, 1024, 6);
  g.fillStyle = '#ffffff'; g.font = 'bold 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(`${sub} · ${text.toUpperCase()}`, 512, 33);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function createRace(scene, opts = {}) {
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const toast = typeof opts.toast === 'function' ? opts.toast : () => {};
  const TAG = opts.tag || 'R2AK', R2AK = TAG === 'R2AK', bestKey = R2AK ? BEST_KEY : `foillab.race.${TAG.toLowerCase().replace(/\W+/g, '-')}.best`;
  const G = (opts.gates || []).map((g) => ({ ...g, x: g.x * WORLD_SCALE, z: g.z * WORLD_SCALE }));
  const group = new THREE.Group(); group.name = 'r2ak';
  if (G.length < 2) return { group, startPose: () => null, update() {}, show() {}, dispose() {} };

  // gate frame: across = perpendicular to the mean of the legs in and out
  const dir = (a, b) => { const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; };
  const poleGeo = new THREE.CylinderGeometry(0.45, 0.6, POLE, 8); poleGeo.translate(0, POLE / 2, 0);
  const capGeo = new THREE.SphereGeometry(0.9, 12, 8); capGeo.translate(0, POLE + 0.4, 0);
  const beamGeo = new THREE.CylinderGeometry(2.2, 2.2, 140, 12, 1, true); beamGeo.translate(0, 70, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xff6a12, roughness: 0.55, emissive: 0x000000 });
  const hotMat = new THREE.MeshStandardMaterial({ color: 0xff6a12, roughness: 0.4, emissive: 0xff5a00, emissiveIntensity: 1.4 });
  const doneMat = new THREE.MeshStandardMaterial({ color: 0x7d8a94, roughness: 0.7 });
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const owned = [poleGeo, capGeo, beamGeo, poleMat, hotMat, doneMat, beamMat];
  G.forEach((g, i) => {
    const a = dir(G[Math.max(i - 1, 0)], G[Math.max(i, 1)]), b = dir(G[Math.min(i, G.length - 2)], G[Math.min(i + 1, G.length - 1)]);
    let fx = a.x + b.x, fz = a.z + b.z; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
    g.across = { x: -fz, z: fx };
    const gg = new THREE.Group(); gg.position.set(g.x, 0, g.z); gg.rotation.y = Math.atan2(-g.across.z, g.across.x);   // local +x = across
    const poles = [-HALF, HALF].map((o) => { const m = new THREE.Mesh(poleGeo, poleMat); m.position.x = o; const c = new THREE.Mesh(capGeo, poleMat); m.add(c); gg.add(m); return m; });
    const tex = banner(doc, g.name, LABEL[g.kind] || `GATE ${i}`);
    const bm = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2 / 16), bm); ban.position.y = POLE - 1.6;
    gg.add(ban); owned.push(tex, bm, ban.geometry);
    const beam = new THREE.Mesh(beamGeo, beamMat); beam.visible = false; gg.add(beam);
    g.mesh = gg; g.poles = poles; g.beam = beam;
    group.add(gg);
  });
  scene.add(group);

  // HUD line (top centre, out of the way of the controls)
  let hud = null;
  if (doc && doc.body) {
    hud = doc.createElement('div'); hud.className = 'r2ak-hud';
    hud.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 8px);left:50%;transform:translateX(-50%);z-index:5;'
      + 'pointer-events:none;padding:5px 12px;border-radius:14px;background:rgba(12,20,28,.62);color:#fff;'
      + 'font:600 12px/1.3 system-ui,sans-serif;letter-spacing:.02em;white-space:nowrap;backdrop-filter:blur(6px)';
    doc.body.appendChild(hud);
  }
  let best = NaN;
  try { best = parseFloat(localStorage.getItem(bestKey)); } catch (e) { /* storage off */ }

  // state: next = index of the gate to sail through (0 = start), t0 = clock start, done = finish time
  let next = 0, t0 = NaN, done = NaN, lastHud = -1, lastText = '', inStart = false;
  const splits = [];
  function setNext(i) {
    next = i;
    G.forEach((g, k) => {
      const m = k < i ? doneMat : k === i ? hotMat : poleMat;
      for (const p of g.poles) { p.material = m; p.children[0].material = m; }
      g.beam.visible = k === i;
    });
  }
  setNext(0);

  const pass = (g, x, z) => Math.hypot(x - g.x, z - g.z) < HALF + 12;
  function update(pos, shift, t) {
    if (!pos) return;
    const sx = shift ? shift.x || 0 : 0, sz = shift ? shift.z || 0 : 0;
    if (group.position.x !== sx || group.position.z !== sz) { group.position.set(sx, 0, sz); group.updateMatrixWorld(true); }
    const x = pos.x - sx, z = pos.z - sz;
    const atStart = pass(G[0], x, z), gun = atStart && !inStart;
    inStart = atStart;
    if (gun) {   // into the start gate: the gun (again)
      t0 = t; done = NaN; splits.length = 0; setNext(1);
      toast(`${TAG} — go! ${G.length - 1} gates to ${G[G.length - 1].name}.`, { ms: 3000 });
    } else if (next > 0 && next < G.length && pass(G[next], x, z)) {
      const g = G[next], el = t - t0;
      splits.push(el);
      if (g.kind === 'finish') {
        done = el;
        const pb = !(best <= el);
        if (pb) { best = el; try { localStorage.setItem(bestKey, String(el)); } catch (e) { /* storage off */ } }
        toast(!R2AK ? `${g.name}! ${fmt(el)}${pb ? ' (new best)' : ` · best ${fmt(best)}`}.` : pb ? `${g.name}! ${fmt(el)} — the $10,000 is yours (new best).` : `${g.name} in ${fmt(el)} — steak knives. Best ${fmt(best)}.`, { tone: 'info', ms: 7000 });
        setNext(G.length);
      } else {
        toast(`${g.name} · ${fmt(el)}`, { ms: 2600 });
        setNext(next + 1);
      }
    }
    if (hud && (t - lastHud > 0.2 || t < lastHud)) {
      lastHud = t;
      let s;
      if (next === 0) s = `${TAG} · sail through the start at ${G[0].name}${Number.isFinite(best) ? ` · best ${fmt(best)}` : ''}`;
      else if (next >= G.length) s = `${TAG} · finished ${fmt(done)} · back through the start to race again`;
      else { const g = G[next]; s = `${TAG} · ${next}/${G.length - 1} ${g.name} · ${(Math.hypot(x - g.x, z - g.z) / 1000).toFixed(2)} km · ${fmt(t - t0)}`; }
      if (s !== lastText) { lastText = s; hud.textContent = s; }
    }
  }

  // start pose: 120 m short of the start gate, on the first leg's line
  function startPose() {
    const d = dir(G[0], G[1]);
    return { px: G[0].x - d.x * 120, pz: G[0].z - d.z * 120, tackSide: 1 };
  }

  function dispose() {
    scene.remove(group);
    for (const o of owned) if (o && o.dispose) o.dispose();
    if (hud && hud.parentNode) hud.parentNode.removeChild(hud);
  }
  function show(on) {   // hidden while a fantasy map is up
    group.visible = !!on;
    if (hud) hud.style.display = on ? '' : 'none';
  }
  return { group, startPose, update, show, dispose, get next() { return next; }, splits };
}
