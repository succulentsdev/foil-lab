// worldMap.js — the menu's world map: every real sailing area (areas.js) as a pin on a Mercator world. Pins that sit too
// close to tell apart merge into a numbered bubble; a tap on it zooms in until they separate (world → West Coast → SF Bay).
// Coastlines come from worldMapData.js (Natural Earth, baked by tools/bake_world_map.mjs); finer layers swap in once
// the view sits inside their box. Plain SVG + buttons, no three.js. menu.js loads it on demand:
//   createWorldMap(host, { places: [{ id, name, sub, lat, lon, img }], selected, onPick(id),
//                          current?, action?: { label, note, onGo(id) } })  →  Promise<{ select(id), dispose() }>
// With `action` (the in-game menu) a pick only moves the selection; the card's button sails there (a reload).
import { LAYERS } from './worldMapData.js';

const X = (lon) => (lon + 180) / 360 * 1000;
const Y = (lat) => { const p = lat * Math.PI / 180; return 1000 / (2 * Math.PI) * (Math.PI - Math.log(Math.tan(Math.PI / 4 + p / 2))); };
const WORLD = { cx: 500, cy: 430, w: 1000 };
const MIN_W = 2.4;      // world units across the stage at the closest zoom (~0.9° of longitude)
const MERGE = 30;       // px: pins closer than this share a bubble
// Race to Alaska's real course, drawn as a dashed line (areas.js keeps the compressed in-game gates)
const ROUTES = { r2ak: [[48.117, -122.76], [48.428, -123.365], [50.135, -125.352], [52.16, -128.146], [55.342, -131.646]] };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const deg = (v, pos, neg) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
let uid = 0;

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
  host.innerHTML = `
    <div class="wm-stage">
      <svg class="wm-svg" aria-hidden="true" preserveAspectRatio="none">
        ${LAYERS.map((l, i) => `<g class="wm-layer" data-i="${i}"${i ? ' style="display:none"' : ''}>${i ? '<rect class="wm-sea" x="-2000" y="-2000" width="5000" height="5000"/>' : ''}
          <g transform="scale(.01)"><path id="${id}-l${i}" class="wm-land" d="${l.d}"/>${l.box ? '' : `<use href="#${id}-l${i}" x="-100000"/><use href="#${id}-l${i}" x="100000"/>`}</g></g>`).join('')}
        <g class="wm-grat">${[-60, -30, 0, 30, 60].map((la) => `<line x1="-1000" x2="2000" y1="${Y(la).toFixed(1)}" y2="${Y(la).toFixed(1)}"/>`).join('')}</g>
        ${routes}
      </svg>
      <div class="wm-pins" role="radiogroup" aria-label="Where to sail">
        ${places.map((p) => `<button type="button" class="wm-pin" data-wm-place="${p.id}" role="radio" aria-checked="false" aria-label="${esc(p.name)}, ${esc(p.sub)}"><i aria-hidden="true"></i><span class="wm-lbl">${esc(p.name)}</span></button>`).join('')}
      </div>
      <div class="wm-clusters"></div>
      <button type="button" class="wm-out" hidden aria-label="Zoom out"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M6.5 9h5M13 13l3.5 3.5"/></svg><span>World</span></button>
    </div>
    <div class="wm-card" aria-live="polite"></div>`;
  const stage = host.querySelector('.wm-stage'), svg = host.querySelector('.wm-svg');
  const pinEl = Object.fromEntries([...host.querySelectorAll('.wm-pin')].map((b) => [b.dataset.wmPlace, b]));
  const clusterBox = host.querySelector('.wm-clusters'), out = host.querySelector('.wm-out'), card = host.querySelector('.wm-card');
  const layers = [...host.querySelectorAll('.wm-layer')];

  let W = 1, H = 1, view = { ...WORLD }, stack = [], groups = [], raf = 0, dead = false;
  const rect = (v) => { const h = v.w * H / W; return [v.cx - v.w / 2, v.cy - h / 2, v.cx + v.w / 2, v.cy + h / 2]; };
  const toPx = (p, v) => { const [x0, y0] = rect(v); return [(p.x - x0) / v.w * W, (p.y - y0) / v.w * W]; };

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
    const xs = ms.map((p) => p.x), ys = ms.map((p) => p.y);
    const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
    const w = Math.max(MIN_W, bw * 1.5, bh * 1.5 * W / H);
    return { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, w };
  }

  function draw() {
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
  }
  function settle() { regroup(view); draw(); labels(); }

  function zoomTo(target, push, done) {
    if (push) stack.push({ ...view }); else if (push === false) stack.pop();
    if (target.w > 1000) target = { ...WORLD };
    const from = { ...view }, t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 520;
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
    card.innerHTML = `<span class="wm-thumb" style="background-image:url('${esc(p.img)}')" aria-hidden="true"></span>
      <span class="wm-card-text"><span class="wm-card-name">${esc(p.name)}</span><span class="wm-card-sub">${esc(p.sub)}</span>
        <span class="wm-card-geo">${deg(p.lat, 'N', 'S')} · ${deg(p.lon, 'E', 'W')}</span></span>
      ${opts.action ? `<button type="button" class="wm-go"${here ? ' disabled' : ''}>${here ? 'Sailing here' : esc(opts.action.label)}${!here && opts.action.note ? `<small>${esc(opts.action.note)}</small>` : ''}</button>` : ''}`;
  }
  function select(pid, fromUser) {
    if (!byId[pid]) return;
    sel = pid;
    Object.entries(pinEl).forEach(([k, b]) => b.setAttribute('aria-checked', String(k === pid)));
    clusterBox.querySelectorAll('.wm-bubble').forEach((b, i) => b.classList.toggle('is-sel', groups.filter((g) => g.el)[i].members.some((p) => p.id === pid)));
    paintCard();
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
    if (e.target.closest('.wm-out')) zoomTo(stack[stack.length - 1] || WORLD, false);
    else if (e.target.closest('.wm-go') && opts.action) opts.action.onGo(sel);
  });

  const ro = new ResizeObserver(() => {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    W = r.width; H = r.height;
    if (!raf || view.w) settle();
  });
  ro.observe(stage);
  const r0 = stage.getBoundingClientRect();
  W = r0.width || 360; H = r0.height || 240;
  select(sel);
  settle();

  return {
    select: (pid) => select(pid, false),
    dispose() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); host.innerHTML = ''; host.classList.remove('wm'); },
  };
}
