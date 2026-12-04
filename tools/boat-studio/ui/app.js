// Boat Studio UI: prompt -> /api/generate -> SSE stepper -> Three.js preview of assets/models/boats/<slug>/model.glb.
// Model frame (sim): +X bow, +Y up, +Z starboard, waterline at Y 0.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = (id) => document.getElementById(id);
const STAGES = ['Spec & reference', 'Image-to-3D', 'Blender prep', 'Register'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- viewer ---------------------------------------------------------------------------------------------------------
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1116);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(5, 10, 6); scene.add(sun);
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 2000);
camera.position.set(6, 4, 8);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
const grid = new THREE.GridHelper(60, 60, 0x2a3442, 0x1b222c); grid.position.y = -0.002; scene.add(grid);
const water = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x2a7fd4, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
water.rotation.x = -Math.PI / 2; scene.add(water);
const bowArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0xffaa33); scene.add(bowArrow);

const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/');
const loader = new GLTFLoader().setDRACOLoader(draco);
let current = null, axes = [], currentSlug = null;

function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h, false); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
  camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view); resize();
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

function applyToggles() {
  if (current) current.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) m.wireframe = $('tWire').checked; });
  for (const a of axes) a.visible = $('tAxes').checked;
  water.visible = $('tWater').checked;
}
for (const id of ['tWire', 'tAxes', 'tWater']) $(id).addEventListener('change', applyToggles);

async function preview(slug, entry) {
  const gltf = await loader.loadAsync(`/assets/models/boats/${entry.modelPath.split('models/boats/')[1]}?v=${encodeURIComponent(entry.updated || Date.now())}`);
  if (current) scene.remove(current);
  for (const a of axes) a.parent?.remove(a);
  current = gltf.scene; axes = []; currentSlug = slug;
  scene.add(current);
  const box = new THREE.Box3().setFromObject(current), size = box.getSize(new THREE.Vector3()), loa = entry.spec?.loa || size.x;
  const pivots = [];
  current.traverse((o) => {
    if (/^Pivot_/.test(o.name)) {
      const a = new THREE.AxesHelper(Math.max(0.35, loa * 0.12)); a.material.depthTest = false; a.renderOrder = 10;
      o.add(a); axes.push(a); pivots.push(o.name.replace('Pivot_', ''));
    }
  });
  water.scale.set(loa * 1.8, Math.max(size.z, loa * 0.5) * 2.2, 1);
  bowArrow.position.set(box.max.x + loa * 0.04, 0.01, 0); bowArrow.setLength(loa * 0.18, loa * 0.06, loa * 0.04);
  const c = box.getCenter(new THREE.Vector3()), r = Math.max(size.x, size.y, size.z) * Math.max(1, 1 / camera.aspect);   // narrow panes: back off
  controls.target.copy(c); camera.position.set(c.x + r * 0.9, c.y + r * 0.55, c.z + r * 1.1);
  camera.near = r / 200; camera.far = r * 50; camera.updateProjectionMatrix();
  let tris = 0; current.traverse((o) => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  $('empty').hidden = true;
  $('viewInfo').hidden = false;
  $('viewInfo').textContent = `${entry.name} · ${size.x.toFixed(2)} × ${size.z.toFixed(2)} × ${size.y.toFixed(2)} m · ${Math.round(tris).toLocaleString()} tris · pivots: ${pivots.join(', ') || 'none'} · orange arrow = bow (+X)`;
  applyToggles();
  document.querySelectorAll('.boat').forEach((b) => b.classList.toggle('active', b.dataset.slug === slug));
}

// ---- library --------------------------------------------------------------------------------------------------------
let manifest = { boats: {} };
async function refreshLibrary(select) {
  manifest = await (await fetch('/api/boats')).json();
  const boats = Object.values(manifest.boats || {});
  $('lib').innerHTML = boats.length ? boats.map((b) => {
    const base = `/assets/models/boats/${b.slug}/`;
    return `<div class="boat" data-slug="${esc(b.slug)}"><b>${esc(b.name)}</b>
      <small>${esc(b.spec?.type || '')} · ${b.spec?.loa ?? '?'} m · ${(b.tris || 0).toLocaleString()} tris${b.meshSource ? ' · ' + esc(b.meshSource) : ''}</small>
      <div class="row"><a href="${base}model.glb?dl=1">.glb</a>${b.blendPath ? `<a href="${base}master.blend?dl=1">.blend</a>` : ''}
      <button class="del" data-del="${esc(b.slug)}">Delete</button></div></div>`;
  }).join('') : '<small style="color:var(--dim)">No boats yet.</small>';
  const pick = select || currentSlug;
  if (pick && manifest.boats[pick]) preview(pick, manifest.boats[pick]).catch(showErr);
}
$('lib').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) {
    e.stopPropagation();
    const slug = del.dataset.del;
    if (!confirm(`Delete "${manifest.boats[slug]?.name}"? This removes assets/models/boats/${slug}/ (model.glb, master.blend) and its manifest entry.`)) return;
    await fetch(`/api/boats/${slug}`, { method: 'DELETE' });
    if (currentSlug === slug) { scene.remove(current); current = null; currentSlug = null; $('empty').hidden = false; $('viewInfo').hidden = true; }
    return refreshLibrary();
  }
  if (e.target.closest('a')) return;
  const card = e.target.closest('.boat');
  if (card) preview(card.dataset.slug, manifest.boats[card.dataset.slug]).catch(showErr);
});

// ---- pipeline stepper -------------------------------------------------------------------------------------------------
function resetSteps() {
  $('steps').innerHTML = STAGES.map((s, i) => `<li data-n="${i + 1}"><span class="dot">${i + 1}</span><div>${s}<small></small></div></li>`).join('');
  $('bar').firstElementChild.style.width = '0'; $('ref').innerHTML = ''; $('log').textContent = '';
}
function setStep(n, state, note) {
  const li = $('steps').querySelector(`[data-n="${n}"]`);
  if (!li) return;
  li.className = state;
  li.querySelector('.dot').textContent = state === 'done' ? '✓' : state === 'failed' ? '!' : n;
  if (note != null) li.querySelector('small').textContent = note;
  const done = $('steps').querySelectorAll('.done').length;
  $('bar').firstElementChild.style.width = `${(done + (state === 'running' ? 0.5 : 0)) / STAGES.length * 100}%`;
}
function logLine(s, cls) {
  const d = document.createElement('div'); d.textContent = s; if (cls) d.className = cls;
  $('log').append(d); $('log').scrollTop = $('log').scrollHeight;
}
function showErr(e) { console.warn(e); logLine(String(e?.message || e), 'err'); $('logBox').open = true; }
function showSpec(ev) {
  const s = ev.spec || {}, r = ev.ref || {};
  const rows = [['Type', s.type], ['LOA', s.loa && s.loa + ' m'], ['Beam', s.beam && s.beam + ' m'], ['Mast height', s.mastHeight && s.mastHeight + ' m'],
    ['Draft', s.draft && s.draft + ' m'], ['Foils', s.foilType], ['Rudders', s.rudderCount], ['Sail', s.sailType],
    ['Source', s._lookup?.wikiUrl ? `<a style="color:var(--acc)" target="_blank" href="${esc(s._lookup.wikiUrl)}">${esc(s._lookup.wikiTitle)}</a>` : 'preset / class table']];
  $('ref').innerHTML = (ev.refPath ? `<img src="/${esc(ev.refPath)}?t=${Date.now()}" alt="reference"><small>${esc(r.source)} · background: ${esc(r.bg)} · ${esc(r.title)}</small>` : '')
    + `<table class="spec">${rows.filter((x) => x[1] != null).map(([k, v]) => `<tr><td>${k}</td><td>${k === 'Source' ? v : esc(v)}</td></tr>`).join('')}</table>`;
}
let lastStage = 0;
function onEvent(ev) {
  if (ev.type === 'stage') {
    if (ev.state === 'running') lastStage = ev.n;
    const note = ev.state === 'done' ? (ev.source ? `mesh: ${ev.source}` : ev.tris ? `${ev.tris.toLocaleString()} tris, ${ev.size?.join(' × ')} m` : 'done') : 'running…';
    setStep(ev.n, ev.state, note);
  } else if (ev.type === 'spec') showSpec(ev);
  else if (ev.type === 'log') { logLine(ev.line); const m = /^\[add-boat\] (.*)/.exec(ev.line); if (m && lastStage) $('steps').querySelector(`[data-n="${lastStage}"] small`).textContent = m[1].slice(0, 90); }
  else if (ev.type === 'result') refreshLibrary(ev.slug);
  else if (ev.type === 'end') {
    if (ev.code !== 0) { if (lastStage) setStep(lastStage, 'failed'); logLine(`pipeline exited with code ${ev.code}`, 'err'); $('logBox').open = true; }
    busy(false);
  }
}

// ---- generate -----------------------------------------------------------------------------------------------------------
const readB64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: f.name, b64: r.result }); r.onerror = rej; r.readAsDataURL(f); });
function busy(on) { $('gen').disabled = on; $('gen').textContent = on ? 'Generating…' : 'Generate Boat'; }
$('advBtn').onclick = () => $('adv').classList.toggle('open');
$('prompt').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (!name) return;
  resetSteps(); busy(true); lastStage = 0;
  const body = { name, noAi: $('noAi').checked };
  if ($('fImage').files[0]) body.image = await readB64($('fImage').files[0]);
  if ($('fMesh').files[0]) body.mesh = await readB64($('fMesh').files[0]);
  const r = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) { showErr(j.error); return busy(false); }
  const es = new EventSource(`/api/jobs/${j.job}/events`);
  es.onmessage = (m) => { const ev = JSON.parse(m.data); onEvent(ev); if (ev.type === 'end') es.close(); };
  es.onerror = () => { if (es.readyState === EventSource.CLOSED) busy(false); };
});

async function showStatus() {
  const s = await (await fetch('/api/status')).json();
  $('status').innerHTML = [s.blender ? 'Blender ✓' : '<span class="err">Blender missing</span>',
    s.gradio_client ? 'HF Spaces ✓' : 'HF Spaces ✗', s.hfToken ? 'HF token ✓' : 'no HF token', s.rembg ? 'rembg ✓' : 'bg: built-in'].join(' · ');
}
resetSteps(); showStatus(); refreshLibrary();
window.__studio = { scene, get current() { return current; }, get axes() { return axes; } };
