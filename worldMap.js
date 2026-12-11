// worldMap.js — the menu's world map: every real sailing area (areas.js) as a pin on a Mercator world. Pins that sit too
// close to tell apart merge into a numbered bubble; a tap on it zooms in until they separate (world → West Coast → SF Bay).
// Coastlines come from worldMapData.js (Natural Earth, baked by tools/bake_world_map.mjs); finer layers swap in once
// the view sits inside their box. The chart is a tilted three.js plane with standing pins, and the card turns a small 3D
// model of the picked place, built from the sim's own height maps (assets/menu/dem-<id>.png, north up, 0 = water).
// Without WebGL it falls back to the flat SVG chart and the photo card. menu.js loads it on demand:
//   createWorldMap(host, { places: [{ id, name, sub, lat, lon, img }], selected, onPick(id),
//                          current?, action?: { label, note, onGo(id) } })  →  Promise<{ select(id), dispose() }>
// With `action` (the in-game menu) a pick only moves the selection; the card's button sails there (a reload).
import * as THREE from 'three';
import { LAYERS } from './worldMapData.js';

const X = (lon) => (lon + 180) / 360 * 1000;
const Y = (lat) => { const p = lat * Math.PI / 180; return 1000 / (2 * Math.PI) * (Math.PI - Math.log(Math.tan(Math.PI / 4 + p / 2))); };
const WORLD2D = { cx: 500, cy: 430, w: 1000 }, WORLD3D = { cx: 500, cy: 470, w: 1000 };
const MIN_W = 2.4;      // world units across the stage at the closest zoom (~0.9° of longitude)
const MERGE = 30;       // px: pins closer than this share a bubble
// Race to Alaska's real course, drawn as a dashed line (areas.js keeps the compressed in-game gates)
const ROUTES = { r2ak: [[48.117, -122.76], [48.428, -123.365], [50.135, -125.352], [52.16, -128.146], [55.342, -131.646]] };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const deg = (v, pos, neg) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
let uid = 0;
// height-map span and highest point (m) per place, for the card's model (relief is exaggerated so flat lakes still read)
const DEM = { cda: [49.6, 1046], tahoe: [49.6, 1314], sfbay: [49.6, 748], garda: [49.6, 2778], hoodriver: [11.2, 666], ocean: [11.2, 27],
  sydney: [11.2, 100], goldengate: [11.2, 298], r2ak: [7.2, 1033] };
const KIND = { cda: 'Lake', tahoe: 'Lake', garda: 'Lake', sfbay: 'Bay', goldengate: 'Bay', sydney: 'Harbour', hoodriver: 'River gorge', ocean: 'Open ocean', r2ak: 'Race route' };
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- the chart as a picture: ocean, faint grid, land, coast, routes; finer layers painted over inside their boxes
const RINGS = LAYERS.map((l) => [...l.d.matchAll(/M(-?\d+) (-?\d+)l([^z]*)z/g)].map((m) => {
  let x = +m[1], y = +m[2];
  const r = [x / 100, y / 100], n = m[3].match(/-?\d+/g) || [];
  for (let i = 0; i < n.length; i += 2) { x += +n[i]; y += +n[i + 1]; r.push(x / 100, y / 100); }
  return r;
}));
function paintChart(cv, x0, y0, w, h) {
  const g = cv.getContext('2d'), sx = cv.width / w, sy = cv.height / h, P = (x, y) => [(x - x0) * sx, (y - y0) * sy];
  g.fillStyle = '#0a1727'; g.fillRect(0, 0, cv.width, cv.height);
  // graticule in whole degrees (30° on the world, finer as the view shrinks); the equator a little brighter
  const span = w * 0.36, step = [30, 10, 5, 2, 1, 0.5, 0.25, 0.1].find((s) => span / s >= 3) || 0.1, L = Math.max(1, cv.width / 900);
  g.lineWidth = 1;
  for (let lo = Math.ceil((x0 * 0.36 - 180) / step) * step; lo <= (x0 + w) * 0.36 - 180; lo += step) {
    g.strokeStyle = 'rgba(237,232,220,.055)'; g.beginPath(); g.moveTo(P(X(lo), 0)[0], 0); g.lineTo(P(X(lo), 0)[0], cv.height); g.stroke();
  }
  for (let la = -80; la <= 80; la += step) {
    const y = Y(la); if (y < y0 || y > y0 + h) continue;
    g.strokeStyle = la === 0 ? 'rgba(237,232,220,.12)' : 'rgba(237,232,220,.055)'; g.beginPath(); g.moveTo(0, P(0, y)[1]); g.lineTo(cv.width, P(0, y)[1]); g.stroke();
  }
  g.lineJoin = 'round';
  LAYERS.forEach((l, li) => {
    const b = l.box;
    if (b && (b[2] < x0 || b[0] > x0 + w || b[3] < y0 || b[1] > y0 + h || w > (b[2] - b[0]) * 6)) return;
    g.save();
    if (b) { const [ax, ay] = P(b[0], b[1]), [bx, by] = P(b[2], b[3]); g.beginPath(); g.rect(ax, ay, bx - ax, by - ay); g.clip(); g.fillStyle = '#0a1727'; g.fill(); }
    for (const off of b ? [0] : [-1000, 0, 1000]) {
      g.beginPath();
      for (const r of RINGS[li]) {
        let lo = 1e9, hi = -1e9;
        for (let i = 0; i < r.length; i += 2) { if (r[i] < lo) lo = r[i]; if (r[i] > hi) hi = r[i]; }
        if (hi + off < x0 || lo + off > x0 + w) continue;
        for (let i = 0; i < r.length; i += 2) { const [px, py] = P(r[i] + off, r[i + 1]); if (i) g.lineTo(px, py); else g.moveTo(px, py); }
        g.closePath();
      }
      // shallow-water halo off the coast (two soft strokes under the land), then the land and a fine coastline
      g.strokeStyle = 'rgba(72,150,200,.09)'; g.lineWidth = L * 7; g.stroke();
      g.strokeStyle = 'rgba(96,176,222,.14)'; g.lineWidth = L * 3; g.stroke();
      g.fillStyle = '#223244'; g.fill();
      g.strokeStyle = 'rgba(237,232,220,.42)'; g.lineWidth = L; g.stroke();
    }
    g.restore();
  });
  g.strokeStyle = '#E67E22'; g.setLineDash([6, 6]); g.lineWidth = Math.max(1.5, cv.width / 700);
  for (const pts of Object.values(ROUTES)) { g.beginPath(); pts.forEach(([la, lo], k) => { const [px, py] = P(X(lo), Y(la)); if (k) g.lineTo(px, py); else g.moveTo(px, py); }); g.stroke(); }
  g.setLineDash([]);
}

// ---- the tilted chart: a perspective camera over the Mercator plane; tilts more as it zooms in
function makeChart(stage) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });   // throws without WebGL: the caller falls back
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'wm-gl';
  stage.prepend(renderer.domElement);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(38, 2, 0.01, 10000);
  scene.fog = new THREE.Fog(0x081220, 10, 100);
  const tex = (cv) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t; };
  const wc = document.createElement('canvas'); wc.width = wc.height = 2048; paintChart(wc, 0, 0, 1000, 1000);
  const wt = tex(wc), wm = new THREE.MeshBasicMaterial({ map: wt }), plane = new THREE.PlaneGeometry(1000, 1000);
  for (const off of [-1000, 0, 1000]) { const m = new THREE.Mesh(plane, wm); m.rotation.x = -Math.PI / 2; m.position.set(500 + off, 0, 500); scene.add(m); }
  const dc = document.createElement('canvas'); dc.width = dc.height = 1536;
  const dt = tex(dc), dm = new THREE.MeshBasicMaterial({ map: dt }), unit = new THREE.PlaneGeometry(1, 1);
  const detail = new THREE.Mesh(unit, dm); detail.rotation.x = -Math.PI / 2; detail.visible = false; scene.add(detail);
  let placed = null, W = 1, H = 1, painted = '';
  const v3 = new THREE.Vector3();
  const tilt = (w) => (58 - 22 * Math.min(1, Math.max(0, Math.log(w / 3) / Math.log(1000 / 3)))) * Math.PI / 180;
  function place(v) {
    if (placed && placed.cx === v.cx && placed.cy === v.cy && placed.w === v.w) return;
    placed = { ...v };
    const t = tilt(v.w), d = v.w / (2 * Math.tan(cam.fov * Math.PI / 360) * cam.aspect);
    cam.position.set(v.cx, d * Math.cos(t), v.cy + d * Math.sin(t)); cam.near = d * 0.02; cam.far = d * 30; cam.updateProjectionMatrix();
    cam.lookAt(v.cx, 0, v.cy); cam.updateMatrixWorld();
    scene.fog.near = d * 1.1; scene.fog.far = d * 3.2;
  }
  return {
    size(w, h) { W = w; H = h; renderer.setSize(w, h, false); cam.aspect = w / h; placed = null; },
    toPx(p, v) { place(v); v3.set(p.x, 0, p.y).project(cam); return v3.z > 1 ? [-1e4, -1e4] : [(v3.x + 1) / 2 * W, (1 - v3.y) / 2 * H]; },
    // a sharper patch of chart round the view (the 2048 world texture blurs below ~a country)
    sharpen(v) {
      if (v.w > 400) { detail.visible = false; return; }
      const x0 = v.cx - v.w * 1.6, y0 = v.cy - v.w * 2.4, w = v.w * 3.2, h = v.w * 3.3, key = [x0, y0, w].join();
      if (key !== painted) { painted = key; paintChart(dc, x0, y0, w, h); dt.needsUpdate = true; }
      detail.scale.set(w, h, 1); detail.position.set(x0 + w / 2, v.w * 0.0004, y0 + h / 2); detail.visible = true;
    },
    render(v) { place(v); renderer.render(scene, cam); },
    fit(ms) {
      const xs = ms.map((p) => p.x), ys = ms.map((p) => p.y), bh = Math.max(...ys) - Math.min(...ys);
      return { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2 + bh * 0.1,
        w: Math.max(MIN_W, (Math.max(...xs) - Math.min(...xs)) * 1.7, bh * 2.1 * W / H) };
    },
    dispose() { plane.dispose(); unit.dispose(); wm.dispose(); dm.dispose(); wt.dispose(); dt.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); },
  };
}

// ---- the card's model: the picked place's terrain on a dark plinth, water at y = 0, slowly turning
const LOW = new THREE.Color('#4f6a4a'), MID = new THREE.Color('#7d7a5c'), HIGH = new THREE.Color('#d9d4c6'), SAND = new THREE.Color('#9a8f6e');
const demCache = {};
function loadDem(id) {
  return demCache[id] || (demCache[id] = new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); res({ n: im.width, d: g.getImageData(0, 0, im.width, im.height).data }); };
    im.onerror = () => { delete demCache[id]; rej(new Error(`no height map for ${id}`)); };
    im.src = new URL(`./assets/menu/dem-${id}.png`, import.meta.url).href;
  }));
}
function buildModel(id, dem) {
  const grp = new THREE.Group(), rel = 0.05 + 0.16 * Math.min(1, DEM[id][1] / 1500), seg = 110, n = dem.n;
  const at = (u, v) => {   // bilinear sample, 0 water, 1..255 land
    const x = Math.min(n - 1, Math.max(0, u * (n - 1))), y = Math.min(n - 1, Math.max(0, v * (n - 1))), i = Math.floor(x), j = Math.floor(y);
    const i1 = Math.min(n - 1, i + 1), j1 = Math.min(n - 1, j + 1), fx = x - i, fy = y - j, s = (a, b) => dem.d[(b * n + a) * 4];
    return s(i, j) * (1 - fx) * (1 - fy) + s(i1, j) * fx * (1 - fy) + s(i, j1) * (1 - fx) * fy + s(i1, j1) * fx * fy;
  };
  const geo = new THREE.PlaneGeometry(1, 1, seg, seg); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const s = at(pos.getX(i) + 0.5, pos.getZ(i) + 0.5), land = s > 0.5, t = land ? (s - 1) / 254 : 0;
    pos.setY(i, land ? 0.004 + Math.pow(t, 0.85) * rel : -0.02);
    if (!land) c.copy(SAND); else if (t < 0.05) c.copy(SAND).lerp(LOW, t / 0.05); else if (t < 0.45) c.copy(LOW).lerp(MID, (t - 0.05) / 0.4); else c.copy(MID).lerp(HIGH, Math.min(1, (t - 0.45) / 0.45));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  grp.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })));
  const swell = id === 'ocean', wg = new THREE.PlaneGeometry(1, 1, swell ? 40 : 1, swell ? 40 : 1); wg.rotateX(-Math.PI / 2);
  if (swell) { const p = wg.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, 0.012 * Math.sin(p.getX(i) * 22 + p.getZ(i) * 9) + 0.008 * Math.sin(p.getZ(i) * 31)); wg.computeVertexNormals(); }
  grp.add(new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x1f5f8f, roughness: 0.25, metalness: 0.2, emissive: 0x0a2840, emissiveIntensity: 0.6, transparent: true, opacity: 0.92 })));
  const base = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 1), new THREE.MeshStandardMaterial({ color: 0x111c2a, roughness: 0.8 })); base.position.y = -0.061; grp.add(base);
  return grp;
}
function makeModel() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1.5, 0.01, 20);
  scene.add(new THREE.HemisphereLight(0xbcd3ff, 0x1a2433, 2.3));
  const sun = new THREE.DirectionalLight(0xffe2c0, 3.4); sun.position.set(-2, 3, 1.5); scene.add(sun);
  cam.position.set(0, 1.05, 1.55); cam.lookAt(0, 0, 0);
  let model = null, want = null, raf = 0, on = false, spin = 0.6, last = 0;
  const drop = () => { if (!model) return; scene.remove(model); model.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); model = null; };
  const frame = (now) => {
    raf = 0;
    if (!on || !model) return;
    if (!reduceMotion()) spin += Math.min(0.05, (now - (last || now)) / 1000) * 0.25;
    last = now; model.rotation.y = spin; renderer.render(scene, cam);
    raf = requestAnimationFrame(frame);
  };
  const kick = () => { if (on && model && !raf) { last = 0; raf = requestAnimationFrame(frame); } };
  return {
    el: renderer.domElement,
    mount(box) {
      box.appendChild(renderer.domElement);
      const r = box.getBoundingClientRect(), w = r.width || 108, h = r.height || 72;
      renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
      if (model) renderer.render(scene, cam);
    },
    show(id) {
      want = id;
      return loadDem(id).then((dem) => {
        if (want !== id) return;
        drop(); model = buildModel(id, dem); model.rotation.y = spin; scene.add(model);
        renderer.render(scene, cam); renderer.domElement.classList.add('is-on'); kick();
      });
    },
    run(v) { on = v; if (v) kick(); },
    dispose() { on = false; cancelAnimationFrame(raf); drop(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); },
  };
}

function loadCSS() {
  const href = new URL('./worldMap.css', import.meta.url).href;
  let link = document.querySelector(`link[href="${href}"]`);
  if (link) return link.sheet ? Promise.resolve() : new Promise((r) => { link.addEventListener('load', r, { once: true }); setTimeout(r, 1500); });
  link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = href;
  return new Promise((r) => { link.onload = link.onerror = r; setTimeout(r, 1500); document.head.appendChild(link); });
}

export async function createWorldMap(host, opts) {
  await loadCSS();
  const places = opts.places.map((p) => ({ ...p, x: X(p.lon), y: Y(p.lat) }));
  const byId = Object.fromEntries(places.map((p) => [p.id, p]));
  let sel = byId[opts.selected] ? opts.selected : places[0].id;
  const id = `wm${++uid}`;
  const routes = places.filter((p) => ROUTES[p.id]).map((p) => `<polyline class="wm-route" points="${ROUTES[p.id].map(([la, lo]) => `${X(lo).toFixed(2)},${Y(la).toFixed(2)}`).join(' ')}"/>`).join('');

  host.classList.add('wm');
  let gl = null, model = null;
  host.innerHTML = `
    <div class="wm-stage">
      <svg class="wm-svg" aria-hidden="true" preserveAspectRatio="none">
        ${LAYERS.map((l, i) => `<g class="wm-layer" data-i="${i}"${i ? ' style="display:none"' : ''}>${i ? '<rect class="wm-sea" x="-2000" y="-2000" width="5000" height="5000"/>' : ''}
          <g transform="scale(.01)"><path id="${id}-l${i}" class="wm-land" d="${l.d}"/>${l.box ? '' : `<use href="#${id}-l${i}" x="-100000"/><use href="#${id}-l${i}" x="100000"/>`}</g></g>`).join('')}
        <g class="wm-grat">${[-60, -30, 0, 30, 60].map((la) => `<line x1="-1000" x2="2000" y1="${Y(la).toFixed(1)}" y2="${Y(la).toFixed(1)}"/>`).join('')}</g>
        ${routes}
      </svg>
      <div class="wm-shade" aria-hidden="true"></div>
      <span class="wm-count" aria-hidden="true">${places.length} places to sail</span>
      <span class="wm-north" aria-hidden="true"><i></i>N</span>
      <div class="wm-pins" role="radiogroup" aria-label="Where to sail">
        ${places.map((p) => `<button type="button" class="wm-pin" data-wm-place="${p.id}" role="radio" aria-checked="false" aria-label="${esc(p.name)}, ${esc(p.sub)}"><i aria-hidden="true"></i><span class="wm-lbl">${esc(p.name)}</span></button>`).join('')}
      </div>
      <div class="wm-clusters"></div>
      <button type="button" class="wm-out" hidden aria-label="Zoom out"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M6.5 9h5M13 13l3.5 3.5"/></svg><span>World</span></button>
    </div>
    <div class="wm-list" aria-label="Jump to a place">${places.map((p) => `<button type="button" class="wm-chip" data-wm-go="${p.id}" tabindex="-1">${esc(p.name)}</button>`).join('')}</div>
    <div class="wm-card" aria-live="polite"></div>`;
  const stage = host.querySelector('.wm-stage'), svg = host.querySelector('.wm-svg');
  const pinEl = Object.fromEntries([...host.querySelectorAll('.wm-pin')].map((b) => [b.dataset.wmPlace, b]));
  const clusterBox = host.querySelector('.wm-clusters'), out = host.querySelector('.wm-out'), card = host.querySelector('.wm-card');
  const count = host.querySelector('.wm-count'), chips = [...host.querySelectorAll('.wm-chip')];
  const layers = [...host.querySelectorAll('.wm-layer')];
  try { gl = makeChart(stage); model = makeModel(); svg.style.display = 'none'; host.classList.add('wm-3d'); }
  catch (e) { if (gl) gl.dispose(); gl = model = null; console.warn('world map: flat chart (no WebGL)', e); }
  const WORLD = gl ? WORLD3D : WORLD2D;

  let W = 1, H = 1, view = { ...WORLD }, stack = [], groups = [], raf = 0, dead = false;
  const rect = (v) => { const h = v.w * H / W; return [v.cx - v.w / 2, v.cy - h / 2, v.cx + v.w / 2, v.cy + h / 2]; };
  const toPx = (p, v) => { if (gl) return gl.toPx(p, v); const [x0, y0] = rect(v); return [(p.x - x0) / v.w * W, (p.y - y0) / v.w * W]; };

  // clusters for a view: greedy merge by screen distance, repeated until nothing moves
  function cluster(v) {
    let gs = places.map((p) => ({ members: [p], px: toPx(p, v) }));
    for (let again = true; again;) {
      again = false;
      outer: for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) {
        if (Math.hypot(gs[i].px[0] - gs[j].px[0], gs[i].px[1] - gs[j].px[1]) < MERGE) {
          const m = gs[i].members.concat(gs[j].members);
          gs[i] = { members: m, px: [m.reduce((s, p) => s + toPx(p, v)[0], 0) / m.length, m.reduce((s, p) => s + toPx(p, v)[1], 0) / m.length] };
          gs.splice(j, 1); again = true; break outer;
        }
      }
    }
    return gs;
  }
  // the view that shows these places apart, with room round them
  function fit(ms) {
    if (gl) return gl.fit(ms);
    const xs = ms.map((p) => p.x), ys = ms.map((p) => p.y);
    const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
    const w = Math.max(MIN_W, bw * 1.5, bh * 1.5 * W / H);
    return { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, w };
  }

  function draw() {
    if (gl) gl.render(view);
    const [x0, y0, x1, y1] = rect(view);
    svg.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`);
    let show = 0;   // the finest layer whose box holds the whole view
    LAYERS.forEach((l, i) => { if (l.box && x0 >= l.box[0] && y0 >= l.box[1] && x1 <= l.box[2] && y1 <= l.box[3]) show = i; });
    layers.forEach((g, i) => { g.style.display = i === 0 || i === show ? '' : 'none'; });
    for (const g of groups) {
      const pts = g.members.map((p) => toPx(p, view));
      const cx = pts.reduce((s, q) => s + q[0], 0) / pts.length, cy = pts.reduce((s, q) => s + q[1], 0) / pts.length;
      if (g.el) g.el.style.transform = `translate(${cx}px,${cy}px)`;
      g.members.forEach((p, k) => { pinEl[p.id].style.transform = `translate(${g.el ? cx : pts[k][0]}px,${g.el ? cy : pts[k][1]}px)`; });
    }
  }
  // labels: right of the pin, else left, else hidden (the picked one always shows)
  function labels() {
    const placed = [];
    const items = groups.map((g) => (g.el ? g.el : pinEl[g.members[0].id]));
    items.sort((a, b) => (b.classList.contains('is-sel') || b.getAttribute('aria-checked') === 'true') - (a.classList.contains('is-sel') || a.getAttribute('aria-checked') === 'true'));
    for (const el of items) {
      const lbl = el.querySelector('.wm-lbl');
      el.classList.remove('lbl-left', 'lbl-off');
      const m = /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(el.style.transform);
      if (!lbl || !m) continue;
      const x = +m[1], y = +m[2], w = lbl.offsetWidth + 6, h = 18;
      const boxes = [[x + 12, y - h / 2, x + 12 + w, y + h / 2], [x - 12 - w, y - h / 2, x - 12, y + h / 2]];
      const ok = (b) => b[0] >= 2 && b[2] <= W - 2 && !placed.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])
        && !groups.some((g) => { const [gx, gy] = g.el ? /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(g.el.style.transform).slice(1).map(Number) : toPx(g.members[0], view); return gx > b[0] - 8 && gx < b[2] + 8 && gy > b[1] - 8 && gy < b[3] + 8; });
      const k = ok(boxes[0]) ? 0 : ok(boxes[1]) ? 1 : -1;
      const picked = el.getAttribute('aria-checked') === 'true' || el.classList.contains('is-sel');
      if (k === 1) el.classList.add('lbl-left');
      if (k < 0 && !picked) el.classList.add('lbl-off');
      placed.push(boxes[Math.max(k, 0)]);
    }
  }
  // rebuild bubbles for a view (pins inside a bubble hide; the bubble zooms to them)
  function regroup(v) {
    groups = cluster(v);
    clusterBox.innerHTML = '';
    for (const g of groups) {
      const solo = g.members.length === 1;
      g.members.forEach((p) => { pinEl[p.id].hidden = !solo; });
      if (solo) { g.el = null; continue; }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wm-bubble' + (g.members.some((p) => p.id === sel) ? ' is-sel' : '');
      b.innerHTML = `<i aria-hidden="true">${g.members.length}</i><span class="wm-lbl">${g.members.length} places</span>`;
      b.setAttribute('aria-label', `Zoom in on ${g.members.map((p) => p.name).join(', ')}`);
      b.addEventListener('click', () => zoomTo(fit(g.members), true));
      g.el = b;
      clusterBox.appendChild(b);
    }
    out.hidden = !stack.length;
    count.hidden = !!stack.length;
  }
  function settle() { regroup(view); draw(); labels(); }

  function zoomTo(target, push, done) {
    if (push) stack.push({ ...view }); else if (push === false) stack.pop();
    if (target.w > 1000) target = { ...WORLD };
    const from = { ...view }, t0 = performance.now(), dur = reduceMotion() ? 0 : gl ? 650 : 520;
    if (gl) gl.sharpen(target);
    regroup(target);
    host.querySelectorAll('.wm-pin,.wm-bubble').forEach((el) => el.classList.add('lbl-off'));
    cancelAnimationFrame(raf);
    const step = (now) => {
      if (dead) return;
      const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      view = { cx: from.cx + (target.cx - from.cx) * e, cy: from.cy + (target.cy - from.cy) * e, w: Math.exp(Math.log(from.w) + (Math.log(target.w) - Math.log(from.w)) * e) };
      draw();
      if (k < 1) raf = requestAnimationFrame(step); else { view = { ...target }; settle(); if (done) done(); }
    };
    raf = requestAnimationFrame(step);
  }

  const cur = () => (opts.current && byId[opts.current] ? opts.current : null);
  function paintCard() {
    const p = byId[sel], here = cur() === sel;
    card.innerHTML = `<span class="wm-thumb${model ? ' wm-model' : ''}" style="background-image:url('${esc(p.img)}')" aria-hidden="true"></span>
      <span class="wm-card-text"><span class="wm-card-kind">${esc(KIND[p.id] || 'Water')}</span><span class="wm-card-name">${esc(p.name)}</span><span class="wm-card-sub">${esc(p.sub)}</span>
        <span class="wm-card-facts">${DEM[p.id] ? `<span>${Math.round(DEM[p.id][0])} km across</span>${DEM[p.id][1] > 60 ? `<span>${DEM[p.id][1].toLocaleString('en-US')} m peak</span>` : ''}` : ''}
          <span class="wm-card-geo">${deg(p.lat, 'N', 'S')} · ${deg(p.lon, 'E', 'W')}</span></span></span>
      ${opts.action ? `<button type="button" class="wm-go"${here ? ' disabled' : ''}>${here ? 'Sailing here' : esc(opts.action.label)}${!here && opts.action.note ? `<small>${esc(opts.action.note)}</small>` : ''}</button>` : ''}`;
  }
  function select(pid, fromUser) {
    if (!byId[pid]) return;
    sel = pid;
    Object.entries(pinEl).forEach(([k, b]) => b.setAttribute('aria-checked', String(k === pid)));
    chips.forEach((c) => c.classList.toggle('is-sel', c.dataset.wmGo === pid));
    const chip = chips.find((c) => c.dataset.wmGo === pid);
    if (chip && chip.parentNode.scrollTo) chip.parentNode.scrollTo({ left: chip.offsetLeft - chip.parentNode.clientWidth / 2 + chip.offsetWidth / 2, behavior: reduceMotion() ? 'auto' : 'smooth' });
    clusterBox.querySelectorAll('.wm-bubble').forEach((b, i) => b.classList.toggle('is-sel', groups.filter((g) => g.el)[i].members.some((p) => p.id === pid)));
    paintCard();
    if (model) {
      model.el.classList.remove('is-on'); model.mount(card.querySelector('.wm-model'));
      model.show(pid).catch((e) => console.warn('world map: no lake model', e));
    }
    labels();
    if (fromUser && opts.onPick) opts.onPick(pid);
  }

  host.addEventListener('click', (e) => {
    const pin = e.target.closest('.wm-pin');
    if (pin) {
      const pid = pin.dataset.wmPlace, hadFocus = host.contains(document.activeElement) || document.activeElement === document.body;
      select(pid, true);
      // keyboard can land on a pin hidden in a bubble: zoom until it stands alone
      const g = groups.find((q) => q.el && q.members.some((p) => p.id === pid));
      if (g) zoomTo(fit(g.members), true, () => { if (pinEl[pid].hidden) { const g2 = groups.find((q) => q.el && q.members.some((p) => p.id === pid)); if (g2) zoomTo(fit(g2.members), true, () => hadFocus && pinEl[pid].focus({ preventScroll: true })); } else if (hadFocus) pinEl[pid].focus({ preventScroll: true }); });
      return;
    }
    const chip = e.target.closest('.wm-chip');
    if (chip) {
      const pid = chip.dataset.wmGo, [px, py] = toPx(byId[pid], view);
      if (!pinEl[pid].hidden && px > 20 && px < W - 20 && py > 20 && py < H - 20) { select(pid, true); return; }
      if (stack.length) { stack = []; zoomTo({ ...WORLD }, null, () => pinEl[pid].click()); } else pinEl[pid].click();
      return;
    }
    if (e.target.closest('.wm-out')) zoomTo(stack[stack.length - 1] || WORLD, false);
    else if (e.target.closest('.wm-go') && opts.action) opts.action.onGo(sel);
  });

  const ro = new ResizeObserver(() => {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    W = r.width; H = r.height;
    if (gl) gl.size(W, H);
    if (!raf || view.w) settle();
  });
  ro.observe(stage);
  const r0 = stage.getBoundingClientRect();
  W = r0.width || 360; H = r0.height || 240;
  if (gl) gl.size(W, H);
  // the card's model turns only while the map is on screen
  const io = model && new IntersectionObserver((es) => model.run(es[es.length - 1].isIntersecting));
  if (io) io.observe(stage);
  select(sel);
  settle();

  return {
    select: (pid) => select(pid, false),
    dispose() {
      dead = true; cancelAnimationFrame(raf); ro.disconnect(); if (io) io.disconnect();
      if (model) model.dispose(); if (gl) gl.dispose();
      host.innerHTML = ''; host.classList.remove('wm', 'wm-3d');
    },
  };
}
