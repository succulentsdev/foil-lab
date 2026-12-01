// buoys.js — pass 5: stylized floating course/channel buoys along the sailing track, with red / green / amber
// navigation beacons that light (emissive bulb + a tiny soft PointLight + a gentle blink) in Night mode only.
//
// export createBuoys(scene, { marks: { xW, xE, zW, zE }, distanceToShore(x, z), quality }) ->
//   { group, setShift(x, z), setMode('day'|'night'), update(t, heightAt?), nightLights, list, dispose }
// Positions are in the terrain's UNSLID frame (the course marks' frame); setShift moves the group like landmarks.
// The PointLights stay in the scene by day at intensity 0, so the light count (and every program) is the same in
// Day and Night. Purely visual: nothing here touches the physics or the autopilot.
import * as THREE from 'three';
import { LOOK } from './look.js';

const COL = { red: 0xff2a1c, green: 0x22ff6a, amber: 0xffa020 };
const PAINT = { red: 0xb8241b, green: 0x1f7a3c, amber: 0xd89a1e };

export function createBuoys(scene, opts = {}) {
  const low = opts.quality === 'low';
  const m = opts.marks || {};
  const group = new THREE.Group(); group.name = 'buoys';
  const dShore = typeof opts.distanceToShore === 'function' ? opts.distanceToShore : () => Infinity;
  const list = [];
  if (!(Number.isFinite(m.xW) && Number.isFinite(m.xE) && m.xE > m.xW)) return stub(group, scene);
  const zW = Number.isFinite(m.zW) ? m.zW : 0, zE = Number.isFinite(m.zE) ? m.zE : zW;
  const zAt = (x) => zW + (zE - zW) * ((x - m.xW) / (m.xE - m.xW));
  // lake side (+z, downwind of the track is the shore side, -z): reds well off the lake side of the legs,
  // greens off the shore side where there is room, ambers just past each gybe mark
  const want = [];
  const span = m.xE - m.xW;
  for (const f of [0.2, 0.5, 0.8]) { const x = m.xW + span * f; want.push({ x, z: zAt(x) + 42, kind: 'red', lit: f === 0.5 }); }
  for (const f of [0.35, 0.65]) { const x = m.xW + span * f; want.push({ x, z: zAt(x) - 48, kind: 'green', lit: f === 0.35 }); }
  want.push({ x: m.xW - 35, z: zAt(m.xW) + 20, kind: 'amber', lit: true }, { x: m.xE + 35, z: zAt(m.xE) + 20, kind: 'amber', lit: false });
  for (const w of want) { const d = dShore(w.x, w.z); if (!(d < 22)) list.push(w); }   // keep clear of the beach (NaN = no terrain: keep)

  // geometry: a faceted can (6 sides), a cone top, a thin mast and the beacon bulb (cel-shaded look)
  const body = new THREE.CylinderGeometry(0.34, 0.42, 0.9, 6, 1); body.translate(0, 0.25, 0);
  const top = new THREE.ConeGeometry(0.34, 0.5, 6); top.translate(0, 0.95, 0);
  const band = new THREE.CylinderGeometry(0.345, 0.345, 0.14, 6, 1, true); band.translate(0, 0.55, 0);
  const pole = new THREE.CylinderGeometry(0.03, 0.03, 0.5, 5); pole.translate(0, 1.4, 0);
  const bulbG = new THREE.SphereGeometry(0.09, 10, 8); bulbG.translate(0, 1.72, 0);
  const geos = [body, top, band, pole, bulbG];
  const mats = [];
  // look pass 08: a warm rim on the buoys by day (the same fresnel × backlight as the boat's, LOOK.boat)
  const RIM = { uBRim: { value: new THREE.Vector4() } };   // rgb × strength (0 at night), power
  const rc = new THREE.Color(LOOK.boat.rimColor);
  const setRim = (on) => RIM.uBRim.value.set(rc.r * LOOK.boat.rimStrength * (on ? 1 : 0), rc.g * LOOK.boat.rimStrength * (on ? 1 : 0), rc.b * LOOK.boat.rimStrength * (on ? 1 : 0), LOOK.boat.rimPower);
  setRim(true);
  const rimPatch = (m) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uBRim = RIM.uBRim;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uBRim;')
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n{ vec3 bv = normalize(vViewPosition); float fr = pow(1.0 - clamp(abs(dot(normal, bv)), 0.0, 1.0), uBRim.w); reflectedLight.indirectDiffuse += uBRim.rgb * material.diffuseColor * fr; }');
    };
    m.customProgramCacheKey = () => 'buoyRim1';
    return m;
  };
  const white = rimPatch(new THREE.MeshStandardMaterial({ color: 0xeeeae0, roughness: 0.6, flatShading: true })); mats.push(white);
  const dark = new THREE.MeshStandardMaterial({ color: 0x23272d, roughness: 0.7, flatShading: true }); mats.push(dark);
  const items = [];
  let nLights = 0;
  list.forEach((b, i) => {
    const g = new THREE.Group(); g.name = 'buoy:' + b.kind;
    const paint = rimPatch(new THREE.MeshStandardMaterial({ color: PAINT[b.kind], roughness: 0.55, flatShading: true })); mats.push(paint);
    const bulbM = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: COL[b.kind], emissiveIntensity: 0, roughness: 0.3 }); mats.push(bulbM);
    const parts = [new THREE.Mesh(body, paint), new THREE.Mesh(top, paint), new THREE.Mesh(band, white), new THREE.Mesh(pole, dark), new THREE.Mesh(bulbG, bulbM)];
    for (const p of parts) { p.castShadow = !low && p.geometry !== bulbG; p.receiveShadow = false; g.add(p); }
    let light = null;
    if (!low && b.lit && nLights < 3) {   // three real lights (one of each colour); the rest are bulbs only
      light = new THREE.PointLight(COL[b.kind], 0, 5, 2.6);   // pass 6: near water only (was 9 m, decay 2) light.position.set(0, 1.75, 0); light.castShadow = false; g.add(light); nLights++;
    }
    g.position.set(b.x, 0, b.z);
    g.rotation.y = i * 0.9;
    g.traverse((o) => o.layers.enable(1));
    group.add(g);
    // blink: red/green a slow 4 s / 3.4 s flash, amber a quick double flash; phases staggered
    const period = b.kind === 'amber' ? 2.6 : b.kind === 'red' ? 4.0 : 3.4;
    items.push({ g, bulbM, light, kind: b.kind, period, phase: i * 0.73, seed: i * 1.37 });
  });
  scene.add(group);

  let night = false;
  function setMode(mode) { night = mode === 'night'; setRim(!night); if (!night) for (const it of items) { it.bulbM.emissiveIntensity = 0; if (it.light) it.light.intensity = 0; } }
  function setShift(x, z) { group.position.set(x || 0, 0, z || 0); group.updateMatrixWorld(true); }   // same convention as landmarks.setShift
  function blink(it, t) {
    const ph = ((t + it.phase) % it.period) / it.period;
    const pulse = (c, w) => Math.exp(-Math.pow((ph - c) / w, 2));   // soft-edged flash
    const on = it.kind === 'amber' ? Math.max(pulse(0.1, 0.05), pulse(0.3, 0.05)) : pulse(0.15, 0.08);
    return 0.12 + 0.88 * on;   // a faint glow between flashes
  }
  function update(t = 0, heightAt) {
    for (const it of items) {
      const p = it.g.position;
      const y = typeof heightAt === 'function' ? heightAt(p.x + group.position.x, p.z + group.position.z, t) : 0;
      p.y = (Number.isFinite(y) ? y : 0) * 0.85 - 0.08;   // floats a little low in the swell
      it.g.rotation.x = 0.07 * Math.sin(t * 1.1 + it.seed); it.g.rotation.z = 0.07 * Math.sin(t * 0.9 + it.seed * 1.7);
      if (!night) continue;
      const k = blink(it, t);
      it.bulbM.emissiveIntensity = 3.2 * k;
      if (it.light) it.light.intensity = 2.2 * k;
    }
  }
  // faint static sources for env's night reflection columns (local = unslid frame)
  const nightLights = list.map((b) => { const c = new THREE.Color(COL[b.kind]); return { x: b.x, z: b.z, y0: 1.5, y1: 1.9, hw: 0.5, r: c.r * 0.35, g: c.g * 0.35, b: c.b * 0.35 }; });
  function dispose() {
    scene.remove(group);
    for (const g of geos) g.dispose();
    for (const mm of mats) mm.dispose();
  }
  return { group, setShift, setMode, update, nightLights, list, get lights() { return nLights; }, dispose };
}

function stub(group, scene) {
  scene.add(group);
  return { group, setShift() {}, setMode() {}, update() {}, nightLights: [], list: [], lights: 0, dispose() { scene.remove(group); } };
}
