// menu.js — the page entry. A bare address opens the title screen (Lake Sim | Fantasy Voyages) and the shared
// setup screen (boat, where, graphics, Sail). Sail reloads with the picks in the address (?boat= &lake= | &map=
// &quality=), and an address that already has them goes straight in: app.js starts and a gear button opens the
// in-game menu (bottom sheet on phones, side panel on desktop) with the same three picks plus Back to title.
// Lake and graphics changes reload (they are baked in at start); boat and fantasy map switch in place through the
// sim panel's own controls. Last picks are kept in localStorage to prefill the title.
import { BOAT_CLASSES, BOAT_CLASS_IDS } from './constants.js';
import { AREAS } from './areas.js';
import { FANTASY_MAPS } from './src/maps/fantasy/index.js';
import { readChoice, detectTier, saveChoice, readStyle } from './quality.js';

const STORE = 'foillab.menu';
const IMG = (n) => `assets/menu/${n}.jpg`;
const GAMES = {
  lake: { name: 'Lake Sim', sub: "Coeur d'Alene, more lakes, three harbours and the open ocean, in the Firewatch look.", img: 'lake-cda', where: 'Lake' },
  fantasy: { name: 'Fantasy Voyages', sub: 'Ten impossible seas, and one river through them all.', img: 'fantasy-cover', where: 'Map' },
};
const LAKE_SUB = { cda: 'Idaho, home water' };
const MAP_SUB = {
  'bioluminescent-trench': 'Glowing basalt walls at night',
  'sunken-megacity': 'Drowned avenues at golden hour',
  'cloud-sea': 'A sea of cloud, floating islands',
  'volcanic-caldera': 'Black water over fire',
  'antarctic-labyrinth': 'A maze of icebergs at dusk',
  'flooded-canopy': 'Under roots and fronds',
  'prismatic-salt-flats': 'An obsidian mirror, a nebula',
  'astral-coral-reverie': 'Clear swells over a glowing reef',
  'clockwork-lotus': 'Lotus, torii, a golden astrolabe',
  'chromatic-mirage': 'An opal slot canyon',
  'dreaming-river': 'All ten worlds on one endless river',
};
const CAT = { voyage: 'Voyage', fantasy: 'Fantasy', psychedelic: 'Mystical' };
const GFX = {
  ultra: { name: 'Ultra', sub: 'Desktop / laptop: richest fantasy maps' },
  high: { name: 'Firewatch', sub: 'Full look: reflections, bloom, sharp shadows' },
  mobile: { name: 'Lite', sub: 'Same style, runs smoother on phones' },
};

const lakeName = (id) => AREAS[id].name.replace(/\s*\(.*\)\s*$/, '');
const lakeSub = (id) => LAKE_SUB[id] || ((/\((.*)\)/.exec(AREAS[id].name) || [])[1] || '');
const mapName = (m) => m.name.replace(/^The /, '');
// every real area as a pin for the world map (worldMap.js)
const places = () => Object.keys(AREAS).map((id) => ({ id, name: lakeName(id), sub: lakeSub(id), lat: AREAS[id].origin.lat, lon: AREAS[id].origin.lon, img: IMG(`lake-${id}`) }));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ICON = {
  back: '<path d="M12.5 4.5L7 10l5.5 5.5"/>',
  close: '<path d="M5 5l10 10M15 5L5 15"/>',
  sail: '<path d="M10 2.5v12.5M10 3.5c3 2.5 4.6 6.3 4.8 11H10M9 5.5c-2.2 2.2-3.5 5.3-3.7 9.5H9"/><path d="M3.5 17h13"/>',
  gear: '<circle cx="10" cy="10" r="2.6"/><path d="M8.6 2.6h2.8l.4 2 1.5.9 1.9-.7 1.4 2.4-1.5 1.3v1.8l1.5 1.3-1.4 2.4-1.9-.7-1.5.9-.4 2H8.6l-.4-2-1.5-.9-1.9.7-1.4-2.4 1.5-1.3V9.1L3.4 7.8l1.4-2.4 1.9.7 1.5-.9z"/>',
  tune: '<path d="M3 6h7.5M15.5 6H17M3 14h1.5M9.5 14H17"/><circle cx="13" cy="6" r="2.3"/><circle cx="7" cy="14" r="2.3"/>',
  lab: '<path d="M8 2.5h4M8.8 2.5v5L4 15.2a1.5 1.5 0 0 0 1.3 2.3h9.4a1.5 1.5 0 0 0 1.3-2.3l-4.8-7.7v-5"/><path d="M6 13h8"/>',
  home: '<path d="M3.5 9.5L10 4l6.5 5.5M5.5 8v8h9V8"/>',
};
const ico = (k, cls = 'fm-ico') => `<svg class="${cls}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

// ---------------------------------------------------------------- state (address ⇄ picks)
function readStore() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
function writeStore(s) { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (e) { /* storage blocked */ } }
const qp = () => new URLSearchParams(location.search);
const hasBoat = (id) => BOAT_CLASS_IDS.includes(id);
const hasMap = (id) => FANTASY_MAPS.some((m) => m.id === id);
const deviceGfx = () => detectTier(window);   // 'high' | 'mobile'
function startPicks() {
  const s = readStore(), c = readChoice(window);
  return {
    game: s.game === 'fantasy' ? 'fantasy' : 'lake',
    boat: hasBoat(s.boat) ? s.boat : 'hobie',
    lake: AREAS[s.lake] ? s.lake : 'cda',
    map: hasMap(s.map) ? s.map : FANTASY_MAPS[0].id,
    gfx: c === 'ultra' || c === 'high' || c === 'mobile' ? c : deviceGfx(),
    look: readStyle(window),
  };
}
function playURL(p) {
  const u = new URL(location.href);
  for (const k of ['boat', 'lake', 'map', 'quality', 'play', 'lab', 'view']) u.searchParams.delete(k);
  u.hash = u.hash.replace(/[#&]?quality=[a-z]+/i, '').replace(/^#?&/, '#');
  if (u.hash === '#') u.hash = '';
  u.searchParams.set('boat', p.boat);
  if (p.game === 'fantasy') u.searchParams.set('map', p.map); else u.searchParams.set('lake', p.lake);
  u.searchParams.set('quality', p.gfx);
  if (p.look === 'stylized' && p.gfx !== 'mobile') u.searchParams.set('style', 'stylized'); else u.searchParams.delete('style');
  return u.href;
}
function saveLook(v) { try { if (v === 'stylized') localStorage.setItem('foillab.style', 'stylized'); else localStorage.removeItem('foillab.style'); } catch (_e) { /* storage blocked */ } }
function sail(p) {
  writeStore({ game: p.game, boat: p.boat, lake: p.lake, map: p.map });
  saveChoice(window, p.gfx); saveLook(p.look);
  location.href = playURL(p);
}

// ---------------------------------------------------------------- shared pieces
function thumb(name, cls) { return `<span class="${cls}" style="background-image:url('${IMG(name)}')" aria-hidden="true"></span>`; }
function boatCards(sel, compact) {
  return BOAT_CLASS_IDS.map((id) => {
    const b = BOAT_CLASSES[id];
    return `<button type="button" class="fm-boat${compact ? ' is-compact' : ''}" data-boat="${id}" role="radio" aria-checked="${id === sel}">
      ${thumb(`boat-${id}`, 'fm-boat-img')}<span class="fm-boat-name">${esc(b.name)}</span><span class="fm-boat-sub">${esc(b.sub)}</span></button>`;
  }).join('');
}
function whereTiles(game, p, compact) {
  const tile = (kind, id, name, sub, img) => `<button type="button" class="fm-tile${compact ? ' is-compact' : ''}" data-${kind}="${id}" role="radio" aria-checked="${(kind === 'lake' ? p.lake : p.map) === id}">
      ${thumb(img, 'fm-tile-img')}<span class="fm-tile-text"><span class="fm-tile-name">${esc(name)}</span><span class="fm-tile-sub">${esc(sub)}</span></span></button>`;
  if (game === 'lake') return `<div class="fm-tiles" role="radiogroup" aria-label="Lake">${Object.keys(AREAS).map((id) => tile('lake', id, lakeName(id), lakeSub(id), `lake-${id}`)).join('')}</div>`;
  if (compact) return `<div class="fm-tiles" role="radiogroup" aria-label="Map">${FANTASY_MAPS.map((m) => tile('map', m.id, mapName(m), MAP_SUB[m.id] || '', m.img || `map-${m.id}`)).join('')}</div>`;
  return Object.keys(CAT).map((c) => {
    const maps = FANTASY_MAPS.filter((m) => m.category === c);
    if (!maps.length) return '';
    return `<h4 class="fm-subh">${CAT[c]}</h4><div class="fm-tiles" role="radiogroup" aria-label="${CAT[c]} maps">${maps.map((m) => tile('map', m.id, mapName(m), MAP_SUB[m.id] || '', m.img || `map-${m.id}`)).join('')}</div>`;
  }).join('');
}
const LOOKS = { default: { name: 'Default', sub: 'The standard look' }, stylized: { name: 'Stylized', sub: 'Fantasy maps: painted fog, matte light, art filter' } };
function lookOpts(sel) {
  return `<div class="fm-gfx fm-look" role="radiogroup" aria-label="Look">${Object.keys(LOOKS).map((k) => `
    <button type="button" class="fm-gfx-opt" data-look="${k}" role="radio" aria-checked="${k === sel}">
      <span class="fm-gfx-name">${LOOKS[k].name}</span><span class="fm-gfx-sub">${LOOKS[k].sub}</span></button>`).join('')}</div>`;
}
function gfxOpts(sel) {
  const dev = deviceGfx();
  return `<div class="fm-gfx" role="radiogroup" aria-label="Graphics">${Object.keys(GFX).map((k) => `
    <button type="button" class="fm-gfx-opt" data-gfx="${k}" role="radio" aria-checked="${k === sel}">
      <span class="fm-gfx-name">${GFX[k].name}${k === dev ? '<i>Best here</i>' : ''}</span><span class="fm-gfx-sub">${GFX[k].sub}</span></button>`).join('')}</div>`;
}
function check(root, attr, val) {
  root.querySelectorAll(`[data-${attr}]`).forEach((b) => b.setAttribute('aria-checked', String(b.dataset[attr] === val)));
}
// scroll a swipe row so the picked card sits at its start
const toStart = (el, pad) => { const r = el.parentElement; r.scrollLeft += el.getBoundingClientRect().left - r.getBoundingClientRect().left - pad; };
// arrow keys move between radios in a group (the group is the nearest [role=radiogroup] or the boat row)
function roving(root) {
  root.addEventListener('keydown', (e) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const t = e.target.closest && e.target.closest('[role=radio]');
    if (!t || !keys[e.key]) return;
    const all = [...t.parentElement.querySelectorAll('[role=radio]')];
    const n = all[(all.indexOf(t) + keys[e.key] + all.length) % all.length];
    if (n) { e.preventDefault(); n.focus(); n.click(); }
  });
}

// ---------------------------------------------------------------- title + setup
function showTitle() {
  document.body.classList.add('fm-on-title');
  const p = startPicks();
  const root = document.createElement('div');
  root.id = 'fl-menu';
  root.className = 'fm-root';
  root.innerHTML = `
  <section class="fm-screen fm-title" id="fm-title" aria-labelledby="fm-title-h">
    <header class="fm-brand">
      <p class="fm-eyebrow">Hydrofoil sailing</p>
      <h1 class="fm-logo" id="fm-title-h">Foil Lab<b>.</b></h1>
    </header>
    <div class="fm-games">${Object.keys(GAMES).map((g) => `
      <button type="button" class="fm-game${g === p.game ? ' is-last' : ''}" data-game="${g}">
        ${thumb(GAMES[g].img, 'fm-game-img')}
        <span class="fm-game-shade" aria-hidden="true"></span>
        <span class="fm-game-text">
          <span class="fm-game-name">${GAMES[g].name}</span>
          <span class="fm-game-sub">${GAMES[g].sub}</span>
          <span class="fm-game-go">${g === p.game && readStore().game ? 'Last sailed' : 'Play'} ${ico('back', 'fm-ico fm-flip')}</span>
        </span>
      </button>`).join('')}
    </div>
    <p class="fm-foot">Keyboard to steer on desktop. Drag to look around.</p>
  </section>
  <section class="fm-screen fm-setup" id="fm-setup" aria-labelledby="fm-setup-h" hidden>
    <header class="fm-bar">
      <button type="button" class="fm-icon-btn" id="fm-back" aria-label="Back to the title screen">${ico('back')}</button>
      <div><p class="fm-eyebrow" id="fm-setup-eyebrow"></p><h2 class="fm-h" id="fm-setup-h">Where to sail</h2></div>
      <ol class="fm-steps" aria-label="Setup steps"><li data-step="where">Where</li><li data-step="boat">Boat</li></ol>
    </header>
    <div class="fm-scroll">
      <section class="fm-sec" data-step="where" aria-labelledby="fm-h-where"><h3 class="fm-sec-h" id="fm-h-where">Where</h3><div id="fm-world" hidden></div><div id="fm-where"></div></section>
      <section class="fm-sec" data-step="boat" aria-labelledby="fm-h-boat"><h3 class="fm-sec-h" id="fm-h-boat">Boat</h3>
        <div id="fm-fleet"></div>
        <div class="fm-boats" role="radiogroup" aria-labelledby="fm-h-boat">${boatCards(p.boat)}</div></section>
      <section class="fm-sec" data-step="boat" aria-labelledby="fm-h-gfx"><h3 class="fm-sec-h" id="fm-h-gfx">Graphics</h3>${gfxOpts(p.gfx)}</section>
      <section class="fm-sec" data-step="boat" aria-labelledby="fm-h-look"><h3 class="fm-sec-h" id="fm-h-look">Look</h3>${lookOpts(p.look)}</section>
    </div>
    <footer class="fm-sailbar">
      <p class="fm-sum" id="fm-sum"></p>
      <button type="button" class="fm-sail fm-next" id="fm-next"><span>Pick a boat</span>${ico('back', 'fm-ico fm-flip')}</button>
      <button type="button" class="fm-sail" id="fm-sail">${ico('sail')}<span>Sail</span></button>
    </footer>
  </section>`;
  document.body.appendChild(root);
  const $ = (id) => root.querySelector('#' + id);
  const title = $('fm-title'), setup = $('fm-setup');
  const sum = () => {
    const where = p.game === 'fantasy' ? mapName(FANTASY_MAPS.find((m) => m.id === p.map)) : lakeName(p.lake);
    $('fm-sum').innerHTML = step === 'where' ? `<b>${esc(where)}</b><span>Next: pick your boat</span>`
      : `<b>${esc(BOAT_CLASSES[p.boat].name)}</b><span>${esc(where)} · ${GFX[p.gfx].name}</span>`;
  };
  // setup is two steps: where (the world map or fantasy map tiles), then boat (the 3D boat row, graphics, look)
  let step = 'where';
  const show = (screen) => {
    title.hidden = screen !== 'title';
    setup.hidden = screen === 'title';
    if (screen !== 'title') {
      step = screen === 'boat' ? 'boat' : 'where';
      setup.dataset.step = step;
      setup.querySelectorAll('[data-step]').forEach((el) => {
        if (el.tagName === 'LI') { el.classList.toggle('is-on', el.dataset.step === step); el.classList.toggle('is-done', step === 'boat' && el.dataset.step === 'where'); }
        else el.hidden = el.dataset.step !== step;
      });
      $('fm-next').hidden = step !== 'where';
      $('fm-sail').hidden = step !== 'boat';
      $('fm-setup-eyebrow').textContent = `${GAMES[p.game].name} · Step ${step === 'where' ? 1 : 2} of 2`;
      $('fm-setup-h').textContent = step === 'where' ? (p.game === 'fantasy' ? 'Pick a map' : 'Where to sail') : 'Pick your boat';
      if (!$('fm-where').childElementCount) $('fm-where').innerHTML = whereTiles(p.game, p);
      $('fm-h-where').textContent = p.game === 'fantasy' ? 'Map' : 'Lake';
      sum();
      setup.querySelector('.fm-scroll').scrollTop = 0;
      if (step === 'boat') {
        const sel = setup.querySelector('.fm-boats [aria-checked="true"]');
        if (sel) toStart(sel, 20);
        fleet();
      } else world();
    } else if (setupSeen && document.activeElement && setup.contains(document.activeElement)) {   // keyboard: back on the card you left
      const g = title.querySelector(`[data-game="${p.game}"]`);
      if (g) g.focus({ preventScroll: true });
    }
    if (screen !== 'title') setupSeen = true;
  };
  let setupSeen = false;
  // the 3D boat row (boatCarousel.js) replaces the cards once it runs; without WebGL the cards stay
  let fleetP = null;
  // has-fleet goes on before the import so the old cards never flash; it comes off again only if the 3D fails
  const fleet = () => fleetP || ($('fm-fleet').closest('.fm-sec').classList.add('has-fleet'), fleetP = import('./boatCarousel.js')
    .then((m) => m.createBoatCarousel($('fm-fleet'), { selected: p.boat, onPick: (id) => { p.boat = id; check(root, 'boat', id); sum(); }, onFail: () => $('fm-fleet').closest('.fm-sec').classList.remove('has-fleet') }))
    .then(() => $('fm-fleet').closest('.fm-sec').classList.add('has-fleet'))
    .catch((e) => { console.warn('boat carousel off:', e); const h = $('fm-fleet'); h.innerHTML = ''; h.className = ''; h.closest('.fm-sec').classList.remove('has-fleet'); }));
  // the world map (worldMap.js) replaces the lake tiles in Lake Sim; Fantasy Voyages keeps its map tiles
  let worldP = null;
  const world = () => {
    const host = $('fm-world'), sec = host.closest('.fm-sec');
    host.hidden = p.game !== 'lake';
    if (p.game !== 'lake') return;
    if (!worldP) sec.classList.add('has-world');
    worldP = worldP || import('./worldMap.js')
      .then((m) => m.createWorldMap(host, { places: places(), selected: p.lake, onPick: (id) => { p.lake = id; check(root, 'lake', id); sum(); } }))
      .catch((e) => { console.warn('world map off:', e); host.innerHTML = ''; host.className = ''; sec.classList.remove('has-world'); worldP = null; return null; });
    worldP.then((w) => { if (w && p.game === 'lake') { w.select(p.lake); sec.classList.add('has-world'); } });
  };
  const toBoat = () => { try { history.pushState({ fm: 'boat' }, ''); } catch (_e) { /* no history */ } show('boat'); };
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.game) {
      if (p.game !== t.dataset.game) $('fm-where').innerHTML = '';
      p.game = t.dataset.game;
      try { history.pushState({ fm: 'setup' }, ''); } catch (_e) { /* no history */ }
      show('setup');
    } else if (t.id === 'fm-back') {
      if (history.state && (history.state.fm === 'setup' || history.state.fm === 'boat')) history.back(); else show(step === 'boat' ? 'setup' : 'title');
    } else if (t.id === 'fm-next') toBoat(); else if (t.dataset.boat) { p.boat = t.dataset.boat; check(root, 'boat', p.boat); sum(); }
    else if (t.dataset.lake) { p.lake = t.dataset.lake; check(root, 'lake', p.lake); sum(); }
    else if (t.dataset.map) { p.map = t.dataset.map; check(root, 'map', p.map); sum(); }
    else if (t.dataset.gfx) { p.gfx = t.dataset.gfx; check(root, 'gfx', p.gfx); sum(); }
    else if (t.dataset.look) { p.look = t.dataset.look; check(root, 'look', p.look); sum(); }
    else if (t.id === 'fm-sail') { t.disabled = true; t.querySelector('span').textContent = 'Rigging…'; sail(p); }
  });
  roving(root);
  const fromHistory = () => (history.state && history.state.fm === 'boat' ? 'boat' : history.state && history.state.fm === 'setup' ? 'setup' : 'title');
  window.addEventListener('popstate', () => show(fromHistory()));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !setup.hidden) $('fm-back').click();
    else if (e.key === 'Enter' && !setup.hidden && !(e.target.closest && e.target.closest('button'))) $(step === 'where' ? 'fm-next' : 'fm-sail').click();
  });
  show(fromHistory());
}

// ---------------------------------------------------------------- in game
function inGameMenu() {
  const ui = document.getElementById('ui');
  const pick = (id) => document.getElementById(id);
  // the panel's Boat, Quality and Lake rows move into this menu (their buttons stay as the live switches)
  const hide = (el) => { if (el) el.style.display = 'none'; };
  hide(pick('fl-h-boat') && pick('fl-h-boat').closest('section'));
  hide(pick('fl-q-k') && pick('fl-q-k').closest('.fl-qrow'));
  hide(pick('fl-sel-lake') && pick('fl-sel-lake').closest('label'));
  hide(pick('fl-gfx-btn'));

  const gear = document.createElement('button');
  gear.type = 'button';
  gear.className = 'fm-gear fl-glass';
  gear.id = 'fm-gear';
  gear.setAttribute('aria-label', 'Menu: boat, location, graphics');
  gear.setAttribute('aria-expanded', 'false');
  gear.setAttribute('aria-controls', 'fm-sheet');
  gear.title = 'Menu (M)';
  gear.innerHTML = `${ico('gear')}<span>Menu</span>`;
  const dock = ui && ui.querySelector('.fl-dock');
  if (dock) dock.insertBefore(gear, dock.firstChild); else document.body.appendChild(gear);

  const root = document.createElement('div');
  root.id = 'fl-menu';
  root.className = 'fm-root fm-ingame';
  root.hidden = true;
  root.innerHTML = `<div class="fm-scrim" data-close></div>
    <aside class="fm-sheet" id="fm-sheet" role="dialog" aria-modal="true" aria-labelledby="fm-sheet-h" tabindex="-1">
      <span class="fm-handle" aria-hidden="true"></span>
      <header class="fm-bar"><div><p class="fm-eyebrow" id="fm-sheet-eyebrow"></p><h2 class="fm-h" id="fm-sheet-h">Menu</h2></div>
        <button type="button" class="fm-icon-btn" data-close aria-label="Close the menu">${ico('close')}</button></header>
      <div class="fm-scroll" id="fm-sheet-body"></div>
    </aside>`;
  document.body.appendChild(root);
  const body = root.querySelector('#fm-sheet-body');
  const current = () => {
    const q = qp(), map = q.get('map');
    const boatBtn = ui && ui.querySelector('[data-boat][aria-pressed="true"]');
    const c = readChoice(window);
    return {
      game: hasMap(map) ? 'fantasy' : 'lake',
      boat: boatBtn ? boatBtn.dataset.boat : hasBoat(q.get('boat')) ? q.get('boat') : 'hobie',
      lake: AREAS[q.get('lake')] ? q.get('lake') : 'cda',
      map: hasMap(map) ? map : readStore().map || FANTASY_MAPS[0].id,
      gfx: c === 'ultra' || c === 'high' || c === 'mobile' ? c : deviceGfx(),
      look: readStyle(window),
    };
  };
  const LAB = /[?&]lab=1\b/.test(location.search);
  const render = () => {
    const p = current();
    root.querySelector('#fm-sheet-eyebrow').textContent = GAMES[p.game].name;
    body.innerHTML = `
      <section class="fm-sec"><h3 class="fm-sec-h">Boat</h3><div id="fm-fleet-g"></div><div class="fm-boats" role="radiogroup" aria-label="Boat">${boatCards(p.boat, true)}</div></section>
      <section class="fm-sec"><h3 class="fm-sec-h">${GAMES[p.game].where}${p.game === 'lake' ? '<small>reloads</small>' : ''}</h3>${whereTiles(p.game, p, true)}</section>
      <section class="fm-sec"><h3 class="fm-sec-h">Graphics<small>reloads</small></h3>${gfxOpts(p.gfx)}</section>
      <section class="fm-sec"><h3 class="fm-sec-h">Look<small>reloads</small></h3>${lookOpts(p.look)}</section>
      <section class="fm-sec fm-rows">
        <button type="button" class="fm-row" data-act="tune">${ico('tune')}<span>Fine-tune graphics</span></button>
        <button type="button" class="fm-row" data-act="lab">${ico('lab')}<span>${LAB ? 'Back to the normal sim' : 'Water lab'}</span></button>
        <button type="button" class="fm-row is-home" data-act="title">${ico('home')}<span>Back to title</span></button>
      </section>`;
  };
  let lastFocus = null;
  // live: the panel's own boat button runs the class swap
  const pickBoat = (id) => {
    const b = ui && ui.querySelector(`#fl-boat-${id}`);
    if (b && id !== current().boat) b.click();
    check(root, 'boat', id);
    setParam('boat', id);
    writeStore({ ...readStore(), boat: id });
  };
  // the 3D boat row (boatCarousel.js) while the menu is open; a swipe swaps the boat once it settles, closing frees it
  let fleetP = null, pending = null, pickT = 0;
  const flush = () => { clearTimeout(pickT); if (pending) { const id = pending; pending = null; pickBoat(id); } };
  const fleetOn = () => {
    const host = body.querySelector('#fm-fleet-g'), sec = host && host.closest('.fm-sec');
    if (!host) return;
    sec.classList.add('has-fleet');
    const mine = fleetP = import('./boatCarousel.js')
      .then((m) => m.createBoatCarousel(host, { selected: current().boat,
        onPick: (id) => { pending = id; clearTimeout(pickT); pickT = setTimeout(flush, 450); },
        onFail: () => sec.classList.remove('has-fleet') }))
      .then((c) => { if (fleetP !== mine) { c.dispose(); return null; } sec.classList.add('has-fleet'); return c; })
      .catch((e) => { console.warn('boat carousel off:', e); host.innerHTML = ''; host.className = ''; sec.classList.remove('has-fleet'); return null; });
  };
  const fleetOff = () => { flush(); const p = fleetP; fleetP = null; if (p) p.then((c) => c && c.dispose()); };
  const setOpen = (open) => {
    if (open === !root.hidden) return;
    if (open) { lastFocus = document.activeElement; render(); } else fleetOff();
    root.hidden = !open;
    gear.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('fm-sheet-open', open);
    if (open) {
      root.querySelector('.fm-sheet').focus({ preventScroll: true });
      body.querySelectorAll('.fm-boats [aria-checked="true"],.fm-tiles [aria-checked="true"]').forEach((el) => toStart(el, 18));
      fleetOn();
    } else if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  };
  const go = (p) => { writeStore({ game: p.game, boat: p.boat, lake: p.lake, map: p.map }); saveChoice(window, p.gfx); saveLook(p.look); location.href = playURL(p); };
  const setParam = (k, v) => { try { const u = new URL(location.href); u.searchParams.set(k, v); history.replaceState(history.state, '', u.href); } catch (_e) { /* no history */ } };
  gear.addEventListener('click', () => setOpen(root.hidden));
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { setOpen(false); return; }
    const t = e.target.closest('button');
    if (!t) return;
    const p = current();
    if (t.dataset.boat) pickBoat(t.dataset.boat);
    else if (t.dataset.lake) {
      if (t.dataset.lake !== p.lake) go({ ...p, lake: t.dataset.lake }); else setOpen(false);
    } else if (t.dataset.map) {   // live: the panel's Lake picker switches fantasy maps in place
      const sel = pick('fl-sel-lake');
      check(root, 'map', t.dataset.map);
      if (sel && t.dataset.map !== qp().get('map')) { sel.value = `fantasy:${t.dataset.map}`; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      writeStore({ ...readStore(), map: t.dataset.map });
      setOpen(false);
    } else if (t.dataset.gfx) {
      if (t.dataset.gfx !== p.gfx) { check(root, 'gfx', t.dataset.gfx); go({ ...p, gfx: t.dataset.gfx }); }
    } else if (t.dataset.look) {
      if (t.dataset.look !== p.look) { check(root, 'look', t.dataset.look); go({ ...p, look: t.dataset.look }); }
    } else if (t.dataset.act === 'tune') {
      setOpen(false);
      const g = pick('fl-gfx-btn');
      if (g) g.click();
    } else if (t.dataset.act === 'lab') {
      const u = new URL(location.href);
      if (LAB) u.searchParams.delete('lab'); else u.searchParams.set('lab', '1');
      location.href = u.href;
    } else if (t.dataset.act === 'title') {
      writeStore({ game: p.game, boat: p.boat, lake: p.lake, map: p.map });
      const u = new URL(location.href);
      u.search = '';
      location.href = u.href;
    }
  });
  roving(root);
  document.addEventListener('keydown', (e) => {
    const tg = e.target && e.target.tagName;
    if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT') return;
    if (e.key === 'Escape' && !root.hidden) { e.stopPropagation(); setOpen(false); }
    else if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) setOpen(root.hidden);
  }, true);
  // Lake Sim: the world map (worldMap.js) over the lake tiles while the sheet is open; its Sail here button reloads
  let worldP = null;
  new MutationObserver(() => {
    if (root.hidden) { const w = worldP; worldP = null; if (w) w.then((m) => m && m.dispose()); return; }
    const p = current(), tiles = body.querySelector('.fm-tiles[aria-label="Lake"]');
    if (p.game !== 'lake' || !tiles || worldP) return;
    const host = document.createElement('div'), sec = tiles.closest('.fm-sec');
    host.className = 'fm-world-g'; tiles.before(host); sec.classList.add('has-world');
    const mine = worldP = import('./worldMap.js')
      .then((m) => m.createWorldMap(host, { places: places(), selected: p.lake, current: p.lake,
        action: { label: 'Sail here', note: 'reloads', onGo: (id) => go({ ...current(), lake: id }) } }))
      .then((w) => { if (worldP !== mine) { w.dispose(); return null; } sec.classList.add('has-world'); return w; })
      .catch((e) => { console.warn('world map off:', e); host.remove(); sec.classList.remove('has-world'); return null; });
  }).observe(root, { attributes: true, attributeFilter: ['hidden'] });
}

async function boot() {
  document.body.classList.add('fm-in-game');
  await import('./app.js');
  // ?boat=: the panel's boat button runs the same class swap a tap would
  const b = qp().get('boat');
  if (b && b !== 'hobie' && hasBoat(b)) { const el = document.getElementById(`fl-boat-${b}`); if (el) el.click(); }
  inGameMenu();
}

// straight in when the address already names the game (a Sail, a shared link, the water lab or a screenshot view)
const IN_GAME = /[?&](boat|lake|map|play|lab|view)=/.test(location.search) || /[?&](nomenu|nointro)\b/.test(location.search);
if (IN_GAME) boot().catch((e) => { console.error(e); if (window.FoilLabVeil) window.FoilLabVeil.fail('The simulator failed to start: ' + (e && e.message ? e.message : e)); });
else showTitle();
