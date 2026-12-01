// pass 2: the J-curve intro: phases in order, ends in follow, finite and above the water; interruptible.
import * as THREE from 'three';
import { createCameraRig, PRESETS, INTRO } from './cameras.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
ok(!PRESETS.some((p) => (p.id || p) === 'drone') && JSON.stringify(PRESETS).includes('Foil'), 'presets: no Drone, Foil present ' + JSON.stringify(PRESETS.map((p) => p.id || p)));
function run(interruptAt = null, how = 'button') {
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 9e4);
  const listeners = {}; const dom = { addEventListener: (k, f) => { (listeners[k] ||= []).push(f); }, removeEventListener() {}, style: {}, clientWidth: 1280, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }), ownerDocument: null, setPointerCapture() {}, releasePointerCapture() {} };
  let interrupted = null;
  const rig = createCameraRig(cam, dom, { onInterrupt: (p) => { interrupted = p; } });
  rig.setPreset('follow', { instant: true });
  rig.playIntro({ instant: true });
  const phases = []; let bad = 0, minY = 1e9, t = 0, x = 0;
  for (let f = 0; f < 60 * 55; f++) {
    const dt = 1 / 60; t += dt;
    const speed = Math.min(2 + t * 0.9, 9), flight = t > 9 ? Math.min(1, (t - 9) / 1.5) : 0; x += speed * dt;
    const S = { t, dt, position: { x, y: 0.4 + 0.5 * flight, z: 0 }, ride: 0.4 + 0.5 * flight, heading: 0, speed, flight, crew: { side: 1 }, wind: { trueDir: Math.PI / 2 } };
    if (interruptAt !== null && Math.abs(t - interruptAt) < dt / 2) { if (how === 'button') rig.setPreset('bow'); else { const ev = (x) => ({ button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: 10, preventDefault() {}, stopPropagation() {} }); (listeners.pointerdown || []).forEach((h) => h(ev(10))); if (how === 'drag') (listeners.pointermove || []).forEach((h) => h(ev(40))); } }
    rig.update(S, dt);
    const p = rig.introPhase; if (rig.introPlaying && phases[phases.length - 1] !== p) phases.push(p);
    if (![cam.position.x, cam.position.y, cam.position.z].every(Number.isFinite)) bad++;
    minY = Math.min(minY, cam.position.y);
  }
  return { phases, bad, minY, preset: rig.preset, playing: rig.introPlaying, interrupted };
}
const a = run();
ok(a.phases.join('>').startsWith('wide>swoop>takeoff>sternOrbit>holdFoil>bowPass>sideArc'.slice(0, a.phases.join('>').length)) && a.phases.length === 7, 'intro phases: ' + a.phases.join(' > '));
ok(!a.playing && a.preset === 'follow', `ends in follow (preset ${a.preset}, playing ${a.playing})`);
ok(a.bad === 0 && a.minY > 0.15, `finite, never below the waterline (min y ${a.minY.toFixed(2)} m)`);
const b = run(3, 'button'); ok(!b.playing && b.preset === 'bow', `a camera button stops it (preset ${b.preset})`);
const tap = run(3, 'tap'); ok(tap.phases.length === 7 && tap.preset === "follow", `a tap without a drag does not stop it (preset ${tap.preset})`);
const c = run(3, 'drag'); ok(!c.playing && c.preset === 'orbit' && c.interrupted === 'orbit', `an Orbit drag stops it (preset ${c.preset}, told ${c.interrupted})`);
console.log(fails ? `${fails} failed` : 'all passed');
