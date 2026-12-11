// boatCarousel.js — the setup screen's boat picker (menu.js): every class model floating in space at its true relative size,
// in one row from the smallest to the largest (manifest LOA), grouped by size. Drag / swipe, horizontal wheel, arrow keys,
// the ‹ › buttons, a tap on a boat or a dot of the strip move the row; the boat in the middle is the pick (onPick(id)).
// The models are the sim's own: createBoat() (the Hobie 14 and every class model, sails and helm) with the manifest's .glb
// hulls swapped in by attachClassHulls, loaded nearest-first. Nothing here touches physics.
//   createBoatCarousel(host, { selected, onPick }) → { select(id), dispose() }; rejects if WebGL or the imports fail.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createBoat } from './boat.js';
import { attachClassHulls, loadBoatManifest } from './boatAssetLoader.js';
import { BOAT_CLASSES, BOAT_CLASS_IDS, HULL, RIG } from './constants.js';

const GROUPS = [
  { name: 'Dinghies and beach cats', max: 5.6 }, { name: 'Sportboats and small foilers', max: 12 },
  { name: 'Grand prix racers', max: 25 }, { name: 'Maxis', max: Infinity },
];
const YAW = -0.38;                       // three-quarter bow view, bow toward the camera
const GAP = (a, b) => 3.5 + 0.18 * (a + b) / 2;   // m of clear space between two boats' footprints
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, k) => a + (b - a) * k;

export async function createBoatCarousel(host, { selected = 'hobie', onPick = () => {}, onFail = () => {} } = {}) {
  const manifest = await loadBoatManifest();
  const loaOf = {};
  if (manifest && manifest.boats) for (const e of Object.values(manifest.boats)) if (e && e.classId && e.spec && e.spec.loa) loaOf[e.classId] = e.spec.loa;
  const B = BOAT_CLASS_IDS.filter((id) => BOAT_CLASSES[id]).map((id, k) => {
    const c = BOAT_CLASSES[id], h = c.hull || {};
    const loa = loaOf[id] || h.length || HULL.length, beam = h.beamOverall || (id === 'hobie' ? HULL.beamOverall : loa * 0.3);
    return { id, k, name: c.name, sub: c.sub || '', loa, beam, mast: (c.rig && c.rig.mastTopY) || RIG.mastTopY };
  }).sort((a, b) => a.loa - b.loa || a.k - b.k);
  B.forEach((b, i) => { b.i = i; b.g = GROUPS.findIndex((g) => b.loa <= g.max); });
  const N = B.length;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = matchMedia('(max-width: 720px)').matches;

  // ---------------------------------------------------------------- DOM
  host.classList.add('fm-fleet');
  host.innerHTML = `
    <div class="fm-fleet-stage" tabindex="0" role="group" aria-roledescription="carousel" aria-label="Boats at true scale, smallest to largest. Left and right arrow keys change the boat.">
      <p class="fm-fleet-load">Loading the fleet…</p></div>
    <div class="fm-fleet-cap">
      <button type="button" class="fm-icon-btn fm-fleet-arr" data-step="-1" aria-label="Smaller boat"><svg class="fm-ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg></button>
      <div class="fm-fleet-txt" aria-live="polite"><p class="fm-fleet-grp"></p><p class="fm-fleet-name"></p><p class="fm-fleet-sub"></p></div>
      <button type="button" class="fm-icon-btn fm-fleet-arr" data-step="1" aria-label="Bigger boat"><svg class="fm-ico fm-flip" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg></button>
    </div>
    <div class="fm-fleet-strip">${GROUPS.map((g, gi) => `<div class="fm-fleet-seg" data-g="${gi}"><p>${esc(g.name)}</p><div class="fm-fleet-dots">${
      B.filter((b) => b.g === gi).map((b) => `<button type="button" class="fm-fleet-dot" data-fleet="${b.i}" aria-label="${esc(b.name)}"><i></i></button>`).join('')}</div></div>`).join('')}</div>`;
  const stage = host.querySelector('.fm-fleet-stage');
  const q = (s) => host.querySelector(s);

  // ---------------------------------------------------------------- renderer + scene
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  stage.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.add(new THREE.HemisphereLight(0xbcd2ee, 0x101820, 0.6));
  const sun = new THREE.DirectionalLight(0xfff1dc, 1.7); sun.position.set(8, 14, 10); scene.add(sun);
  const rim = new THREE.DirectionalLight(0x8fb8ff, 1.1); rim.position.set(-10, 6, -12); scene.add(rim);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 2000);
  const disposables = [envTex, pmrem];
  {   // stars
    const n = small ? 600 : 1100, p = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let k = 0; k < n; k++) { v.randomDirection().multiplyScalar(400 + Math.random() * 300); p.set([v.x + 80, Math.abs(v.y) * 0.9 - 40, -Math.abs(v.z) - 60], k * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.PointsMaterial({ color: 0xcfd8e6, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.75, depthWrite: false });
    scene.add(new THREE.Points(g, m)); disposables.push(g, m);
  }
  const glow = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(0.35, 'rgba(255,255,255,.32)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  disposables.push(glow);

  // ---------------------------------------------------------------- the fleet: the sim's own models, one slot per boat
  const boat = createBoat();
  const S = {
    t: 0, dt: 1 / 30, foil: 'J', rudder: 0,
    position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrixWorld: new THREE.Matrix4(),
    heading: 0, pitch: 0, roll: 0, speed: 0, velocity: new THREE.Vector3(), ride: 0, flight: 0,
    wind: { tws: 5, aws: 7, trueDir: new THREE.Vector3(0, 0, -1), awaLocal: 0.6 },
    sail: { mainAngle: -0.22, jibAngle: -0.2, jibFurl: 1, mainLuff: 0, jibLuff: 0, mainLoad: 0.6, jibLoad: 0.5 },
    crew: { x: 0, side: 1, mode: 'trapeze', lever: 2.2 },
    piercings: [], hullContacts: [], ventilating: [false, false], capsized: false,
  };
  const models = {};
  for (const b of B) models[b.id] = boat.group.getObjectByName(b.id === 'hobie' ? 'Hobie14Turbo' : `class_${b.id}`);
  const slots = B.map((b) => {
    const slot = new THREE.Group(), model = models[b.id];
    slot.name = `fleet_${b.id}`;
    if (model) slot.add(model);
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: glow, color: 0x6fb2ff, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.rotation.x = -Math.PI / 2; halo.scale.set(b.loa * 1.5, Math.max(b.beam, b.loa * 0.45) * 1.7, 1);
    slot.add(halo); disposables.push(halo.geometry, halo.material);
    slot.rotation.y = YAW;
    scene.add(slot);
    // footprint along the row, from the spec (stable while hulls load)
    b.w = b.loa * Math.abs(Math.cos(YAW)) + b.beam * Math.abs(Math.sin(YAW));
    return { b, slot, model, halo, settle: 45, box: new THREE.Box3(), y0: 0, cy: b.mast / 2, h: b.mast + 1 };
  });
  // the row: each boat's footprint, plus clear space that grows a little with size
  const X = []; B.forEach((b, i) => { X.push(i ? X[i - 1] + B[i - 1].w / 2 + GAP(B[i - 1].w, b.w) + b.w / 2 : 0); });
  slots.forEach((s, i) => { s.slot.position.x = X[i]; });
  {   // ruler along the baseline: a tick every metre, longer every 5 and 10
    const pts = [], x0 = -B[0].w / 2 - 4, x1 = X[N - 1] + B[N - 1].w / 2 + 4;
    pts.push(x0, 0, 2, x1, 0, 2);
    for (let m = 0; x0 + m <= x1; m++) { const t = m % 10 === 0 ? 0.9 : m % 5 === 0 ? 0.5 : 0.18; pts.push(x0 + m, 0, 2, x0 + m, -t, 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const m = new THREE.LineBasicMaterial({ color: 0x8a8f98, transparent: true, opacity: 0.45 });
    scene.add(new THREE.LineSegments(g, m)); disposables.push(g, m);
  }

  // drive one model (setBoatClass picks which one update() runs), then every model stays shown inside its slot
  const inv = new THREE.Matrix4(), tmp = new THREE.Box3();
  function drive(ids) {
    for (const id of ids) {
      try { boat.setBoatClass(id); boat.update(S); } catch (err) { /* a model that cannot update keeps its last pose */ }
    }
    for (const id in models) if (models[id]) models[id].visible = true;
  }
  // visible bounds in the slot's frame; the boat then sits with its lowest point on the baseline
  function measure(s) {
    if (!s.model) return;
    s.model.position.y = 0;
    s.slot.updateMatrixWorld(true);
    inv.copy(s.slot.matrixWorld).invert();
    s.box.makeEmpty();
    s.model.traverseVisible((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
      s.box.union(tmp);
    });
    if (s.box.isEmpty()) return;
    s.y0 = -s.box.min.y;
    s.model.position.y = s.y0;
    s.h = s.box.max.y - s.box.min.y;
    s.cy = s.h / 2;
  }
  drive(B.map((b) => b.id));
  slots.forEach(measure);

  // .glb hulls, nearest first (phones: the five around the pick first, then the rest as the row moves)
  const loaded = new Set(['hobie']), loading = new Set();
  const hasGlb = new Set(Object.values((manifest && manifest.boats) || {}).filter((e) => e && e.classId).map((e) => e.classId));
  let busy = 0;
  function pump() {
    const c = Math.round(f), reach = small ? 2 : N;
    const want = B.filter((b) => hasGlb.has(b.id) && !loaded.has(b.id) && !loading.has(b.id) && Math.abs(b.i - c) <= reach)
      .sort((a, b) => Math.abs(a.i - c) - Math.abs(b.i - c));
    while (busy < 2 && want.length && !dead) {
      const b = want.shift(); loading.add(b.id); busy++;
      attachClassHulls({ boat: { group: scene }, renderer, classId: b.id })
        .catch(() => null)
        .then(() => {
          busy--; loading.delete(b.id); loaded.add(b.id);
          if (dead) return;
          const s = slots[b.i]; s.settle = 45; drive([b.id]); measure(s);
          pump();
        });
    }
  }

  // ---------------------------------------------------------------- motion + camera
  let f = Math.max(0, B.findIndex((b) => b.id === selected)), target = f, vel = 0, clock = 0, last = performance.now(), dead = false, picked = B[f].id;
  const tv = () => Math.tan(camera.fov * Math.PI / 360);
  function fit(i) {
    const s = slots[i], b = B[i];
    // the boat whole, and the near edges of its neighbours so the row reads as a lineup
    const gl = i > 0 ? GAP(B[i - 1].w, b.w) : GAP(b.w, b.w), gr = i < N - 1 ? GAP(b.w, B[i + 1].w) : gl;
    const d = Math.max(s.h * 1.4 / (2 * tv()), (b.w + gl + gr + 3) / (2 * tv() * camera.aspect), 5);
    return { d, x: X[i], cy: s.cy };
  }
  function place() {
    const i0 = clamp(Math.floor(f), 0, N - 1), i1 = clamp(i0 + 1, 0, N - 1), u = clamp(f - i0, 0, 1);
    const A = fit(i0), C = fit(i1);
    // between two boats of very different size, ease the distance in log space so the zoom feels even
    const d = Math.exp(lerp(Math.log(A.d), Math.log(C.d), u)), x = lerp(A.x, C.x, u), cy = lerp(A.cy, C.cy, u), el = 0.1;
    camera.position.set(x, cy + d * Math.sin(el), d * Math.cos(el));
    camera.lookAt(x, cy, 0);
    const cur = Math.round(f);
    slots.forEach((s, i) => {
      const on = i === cur;
      s.halo.material.color.setHex(on ? 0xffa45a : 0x6fb2ff);
      s.halo.material.opacity = lerp(s.halo.material.opacity, on ? 0.7 : 0.3, 0.15);
      if (!reduced && s.model) {   // a slow float, a hair of heel
        s.model.position.y = s.y0 + Math.sin(clock * 0.8 + i * 1.7) * 0.012 * s.h;
        s.slot.rotation.z = Math.sin(clock * 0.6 + i) * 0.02;
        s.slot.rotation.y = YAW + Math.sin(clock * 0.25 + i * 0.9) * 0.05;
      }
    });
  }

  // ---------------------------------------------------------------- caption, strip, input
  let shown = -1;
  function caption() {
    const i = clamp(Math.round(f), 0, N - 1);
    if (i === shown) return;
    shown = i;
    const b = B[i];
    q('.fm-fleet-grp').textContent = `${GROUPS[b.g].name} · ${i + 1} of ${N}`;
    q('.fm-fleet-name').textContent = b.name;
    q('.fm-fleet-sub').textContent = `${b.sub}${b.sub ? ' · ' : ''}${b.loa.toFixed(b.loa < 10 ? 2 : 1)} m long`;
    host.querySelectorAll('.fm-fleet-dot').forEach((d) => d.setAttribute('aria-current', String(+d.dataset.fleet === i)));
    host.querySelectorAll('.fm-fleet-seg').forEach((s) => s.classList.toggle('is-on', +s.dataset.g === b.g));
    host.querySelector('[data-step="-1"]').disabled = i === 0;
    host.querySelector('[data-step="1"]').disabled = i === N - 1;
  }
  function go(i) {
    target = clamp(Math.round(i), 0, N - 1); vel = 0;
    const id = B[target].id;
    if (id !== picked) { picked = id; onPick(id); }
    pump();
  }
  host.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.step) go(target + +t.dataset.step);
    else if (t.dataset.fleet) go(+t.dataset.fleet);
  });
  stage.addEventListener('keydown', (e) => {
    const m = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const k = m ? target + m : e.key === 'Home' ? 0 : e.key === 'End' ? N - 1 : null;
    if (k === null) return;
    e.preventDefault(); e.stopPropagation();   // in game: the row's keys don't steer the boat
    go(k);
  });
  let drag = null;
  const perBoat = () => Math.max(120, stage.clientWidth * 0.3);
  stage.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, f0: f, lx: e.clientX, lt: performance.now(), moved: false, id: e.pointerId }; vel = 0; });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; try { stage.setPointerCapture(e.pointerId); } catch (_e) { /* gone */ } stage.classList.add('is-drag'); }
    if (!drag.moved) return;
    const now = performance.now();
    vel = -(e.clientX - drag.lx) / perBoat() / Math.max(0.008, (now - drag.lt) / 1000);
    drag.lx = e.clientX; drag.lt = now;
    f = target = clamp(drag.f0 - dx / perBoat(), -0.4, N - 0.6);
  });
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    stage.classList.remove('is-drag');
    if (drag.moved) go(f + clamp(vel, -12, 12) * 0.18);
    else if (e.type === 'pointerup') {   // a tap: the boat under the finger
      const r = stage.getBoundingClientRect();
      ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(slots.map((s) => s.model).filter(Boolean), true)[0];
      if (hit) { let o = hit.object; while (o && !/^fleet_/.test(o.name)) o = o.parent; const i = o ? slots.findIndex((s) => s.slot === o) : -1; if (i >= 0) go(i); }
    }
    drag = null;
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  let wheelAt = 0;
  stage.addEventListener('wheel', (e) => {   // sideways scroll (trackpad, or Shift + wheel); plain vertical scroll stays the page's
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (!d) return;
    e.preventDefault();
    f = target = clamp(target + d / 240, 0, N - 1); wheelAt = performance.now();
  }, { passive: false });

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();

  function frame(now) {
    if (dead) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (document.hidden || !stage.clientWidth) return;   // setup screen closed or tab hidden: nothing to draw
    clock += dt;
    if (!drag || !drag.moved) {
      if (wheelAt && now - wheelAt > 160) { wheelAt = 0; go(target); }
      f = lerp(f, target, 1 - Math.exp(-dt * (wheelAt ? 20 : 6)));
      if (Math.abs(f - target) < 0.0005) f = target;
    }
    // models: the one in view keeps its sails alive, a newly loaded one settles its crew and foils
    S.t += dt; S.dt = dt;
    const cur = clamp(Math.round(f), 0, N - 1), ids = [];
    slots.forEach((s, i) => { if (s.settle > 0) { s.settle--; ids.push(B[i].id); } else if (i === cur && !reduced) ids.push(B[i].id); });
    try {
      if (ids.length) drive(ids);
      caption(); place();
      renderer.render(scene, camera);
    } catch (err) {   // a broken frame takes the row down and the cards come back
      console.warn('boat carousel stopped:', err);
      api.dispose(); onFail(err);
    }
  }
  q('.fm-fleet-load').remove();
  caption(); pump();
  requestAnimationFrame(frame);

  const api = {
    select(id) { const i = B.findIndex((b) => b.id === id); if (i >= 0) { picked = id; target = i; pump(); } },
    dispose() {
      dead = true; ro.disconnect();
      scene.traverse((o) => {
        if (!o.isMesh) return;
        if (o.geometry) o.geometry.dispose();
        for (const mt of Array.isArray(o.material) ? o.material : [o.material]) {
          if (!mt) continue;
          for (const k of ['map', 'roughnessMap', 'normalMap', 'metalnessMap', 'alphaMap', 'emissiveMap', 'aoMap']) if (mt[k] && mt[k].isTexture) mt[k].dispose();
          mt.dispose();
        }
      });
      for (const d of disposables) d.dispose();
      renderer.dispose(); renderer.forceContextLoss();   // the in-game menu opens and closes it: hand the GL context back
      host.classList.remove('fm-fleet'); host.innerHTML = '';
    },
  };
  return api;
}
