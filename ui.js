// ui.js — Foil Lab interface layer (DOM only, no three.js).
// export function createUI(root, handlers) -> api   (see SPEC.md, "ui.js + index.html + style.css")
// Nothing touches the DOM at import time; everything happens inside createUI.
import { FOILS, FOIL_TYPES } from './foils.js';
import { SIM, BOAT_CLASSES, BOAT_CLASS_IDS } from './constants.js';
import { AREAS, AREA_ID } from './areas.js';   // Lake picker (switching reloads with ?lake=)
import { FANTASY_MAPS, fantasyFromURL } from './src/maps/fantasy/index.js';   // fantasy maps share the Lake picker (no reload)

const MINUS = '−';
const STORE_KEY = 'foilLab.panelCollapsed';
const SPARK_WINDOW_MS = 10000;
const LIFT_BAR_MAX = 150;                       // % of weight at the right end of the lift bar
const DEFAULT_STAGES = ['Displacement', 'Hull skimming', 'Liftoff', 'Steady flight'];

const FOIL_SUB = { J: 'Hook, rises inboard', Z: 'Canted knee', T: 'Fully submerged', N: 'Stock, no foils' };

// Cross-sections seen from astern, starboard side: hull top right, centreline to the left,
// dashed line = waterline when flying.
const FOIL_PATHS = {
  J: 'M34 9V28q0 5.4-5.6 5.2L8 21',
  Z: 'M34 9V18L23 29H10',
  T: 'M34 9V31M23 31H45',
  N: 'M34 9V14',
};

const CAMERAS = [
  { id: 'follow', short: 'Follow', name: 'Follow Boat',
    icon: '<path d="M4 12.5l6-6 6 6M4 17l6-6 6 6"/>' },
  { id: 'bow', short: 'Foil', name: 'Foil Close-up',
    icon: '<circle cx="8.5" cy="8.5" r="5"/><path d="M12.3 12.3L17 17"/>' },
  { id: 'fpv', short: 'Helm', name: 'First Person (helm)',
    icon: '<circle cx="10" cy="6" r="2.6"/><path d="M4.5 17.5q5.5-7 11 0"/>' },
  { id: 'orbit', short: 'Orbit', name: 'Free Orbit',
    icon: '<ellipse cx="10" cy="10" rx="8" ry="4.2"/><circle cx="10" cy="10" r="1.8"/><path d="M15.5 4.6l2.3 1.9-2.8.9"/>' },
];
const CAMERA_IDS = CAMERAS.map(c => c.id);
// Scene pickers (app.js maps them: palette.js applyPreset / WATER_LOOKS)
const SKY_OPTS = ['morning', 'dawn', 'midday', 'noon', 'golden', 'dusk', 'alpenglow', 'pastel', 'overcast', 'fog', 'storm', 'arctic', 'autumn', 'tropical'];
const WATER_OPTS = { lake: 'Lake (default)', glass: 'Glassy', mirror: 'Mirror calm', alpine: 'Alpine clear', lagoon: 'Tropical lagoon', emerald: 'Emerald', glacial: 'Glacial milk', tannin: 'Tannin / bog', ocean: 'Deep ocean', rough: 'Rough & grey' };

// banner shown while something other than the user is steering (setDriven(true, kind))
const DRIVEN_TEXT = {
  demo: 'Demo driving — touch any control to take over',
  auto: 'Autopilot on the shoreline loop — touch any control to take over',
};

const CREW_MODES = [
  { id: 'tramp', label: 'Tramp' },
  { id: 'hike', label: 'Hike' },
  { id: 'trapeze', label: 'Trapeze' },
];
const CREW_MODE_IDS = CREW_MODES.map(m => m.id);

export function pointOfSail(twa) {
  if (twa < 52) return 'Close-hauled';
  if (twa < 75) return 'Close reach';
  if (twa < 110) return 'Beam reach';
  if (twa < 155) return 'Broad reach';
  return 'Run';
}

const signed = (v, dp) => {
  const r = Math.abs(v).toFixed(dp);
  if (Number(r) === 0) return r;
  return (v > 0 ? '+' : MINUS) + r;
};
const minus = s => String(s).replace('-', MINUS);
const pct = v => `${Math.round(v)} %`;

// Range controls. Ranges for wind and TWA come from constants.js (SIM).
const SLIDERS = {
  tws: {
    label: 'True wind speed', min: SIM.windRange[0], max: SIM.windRange[1], step: 0.5, value: 14,
    ends: [`${SIM.windRange[0]} kt`, `${SIM.windRange[1]} kt`],
    fmt: v => `${v.toFixed(1)} kt`, text: v => `${v.toFixed(1)} knots`,
  },
  twa: {
    label: 'Point of sail', min: SIM.twaRange[0], max: SIM.twaRange[1], step: 1, value: 100,
    ends: [`${SIM.twaRange[0]}° upwind`, `${SIM.twaRange[1]}° run`],
    fmt: v => `${Math.round(v)}° · ${pointOfSail(v)}`,
    text: v => `${Math.round(v)} degrees true wind angle, ${pointOfSail(v)}`,
  },
  mainSheet: {
    label: 'Mainsheet', min: 0, max: 100, step: 1, value: 70, ends: ['Eased', 'Sheeted in'],
    fmt: pct, text: v => `${Math.round(v)} percent sheeted in`,
  },
  jibSheet: {
    label: 'Jib sheet', min: 0, max: 100, step: 1, value: 65, ends: ['Eased', 'Sheeted in'],
    fmt: pct, text: v => `${Math.round(v)} percent sheeted in`,
  },
  crewX: {
    label: 'Fore / aft', min: -1, max: 1, step: 0.05, value: 0, zero: 0, ends: ['Aft', 'Fwd'],
    fmt: v => (Math.abs(v) < 0.025 ? 'Centred' : `${v > 0 ? 'Fwd' : 'Aft'} ${Math.round(Math.abs(v) * 100)} %`),
    text: v => (Math.abs(v) < 0.025 ? 'centred' : `${Math.round(Math.abs(v) * 100)} percent ${v > 0 ? 'forward' : 'aft'}`),
  },
  rake: {
    label: 'Foil rake / AoA', min: -2, max: 6, step: 0.25, value: 2, zero: 0,
    ends: [`${MINUS}2°`, '+6°'],
    fmt: v => `${signed(v, 2)}°`, text: v => `${minus(v.toFixed(2))} degrees`,
  },
};

const LOOK_SLIDERS = {
  // Post-Processing
  exposure:            { label: 'Exposure',            min: 0.5, max: 2.0,  step: 0.01,  value: 1.0,  fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Overall scene brightness. Higher washes out whites; lower feels like underexposed film.' },
  bloomStrength:       { label: 'Bloom',               min: 0.0, max: 2.0,  step: 0.01,  value: 0.5,  fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Glow intensity on bright surfaces — sun glints, wave crests. 0 = sharp and clinical. 1–2 = painterly halo.' },
  bloomThreshold:      { label: 'Bloom threshold',     min: 0.5, max: 2.0,  step: 0.01,  value: 1.2,  fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Brightness floor for bloom. Lower lets more surfaces glow; raise to restrict it to the sun path and specular peaks only.' },
  godraysDensity:      { label: 'God rays',            min: 0.0, max: 0.1,  step: 0.001, value: 0.02, fmt: v => v.toFixed(3), text: v => v.toFixed(3), hint: 'Density of volumetric light shafts through the forest and mast. 0 = off. Best at 0.01–0.03; higher reads as haze.' },
  // Water Surface
  skyTint:             { label: 'Sky tint',            min: 0.0, max: 0.5,  step: 0.01,  value: 0.2,  fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'How much horizon sky colour bleeds into the water body. Increases orange at sunset, blue on clear days.' },
  sssIntensity:        { label: 'Crest SSS glow',      min: 0.0, max: 2.0,  step: 0.05,  value: 0.6,  fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Subsurface scatter: turquoise-teal glow at the lit side of wave crests. Best seen in choppy conditions.' },
  glitterNear:         { label: 'Glitter near',        min: 2,   max: 60,   step: 1,     value: 20,   fmt: v => `${v}m`, text: v => `${v} metres`, hint: 'Radius of crisp sun-sparkle around the boat. Beyond this range sparkle softens into a broad glow band.' },
  glitterFar:          { label: 'Glitter far',         min: 20,  max: 400,  step: 5,     value: 160,  fmt: v => `${v}m`, text: v => `${v} metres`, hint: 'Distance at which sparkle fully fades. Shorter = tighter sun path on water.' },
  // Reflections
  reflBlurNear:        { label: 'Refl. blur near',     min: 0.0, max: 8.0,  step: 0.1,   value: 0.6,  fmt: v => v.toFixed(1), text: v => v.toFixed(1), hint: 'Mip blur on close reflections. 0 = mirror-sharp. 3+ = soft and painterly. High values feel more natural on lake water.' },
  reflBlurFar:         { label: 'Refl. blur far',      min: 0.0, max: 8.0,  step: 0.1,   value: 3.2,  fmt: v => v.toFixed(1), text: v => v.toFixed(1), hint: 'Blur on distant reflections (forest, resort). High values stop far reflections reading as sharp mirrors.' },
  reflDistortionShore: { label: 'Shore refl. wobble',  min: 0.5, max: 6.0,  step: 0.1,   value: 2.0,  fmt: v => v.toFixed(1), text: v => v.toFixed(1), hint: 'Wave-normal bend of far-shore reflections. Higher = more animated watery wobble on the treeline.' },
  contactDark:         { label: 'Hull contact shadow', min: 0.0, max: 0.8,  step: 0.02,  value: 0.38, fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Soft dark patch directly under the hulls and where the foil struts pierce the water.' },
  shadowBody:          { label: 'Wave shadow',         min: 0.0, max: 0.5,  step: 0.01,  value: 0.22, fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'How much the boat darkens the water body beneath it. 0 = no shadow. 0.2 = visible dark patch.' },
  // Foam
  foamBright:          { label: 'Foam brightness',     min: 0.3, max: 1.5,  step: 0.02,  value: 0.88, fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Peak brightness of shore foam and wake. Above 1.0 glints bloom. Below 0.5 = muted grey foam.' },
  foamScale:           { label: 'Foam scale',          min: 0.5, max: 2.0,  step: 0.05,  value: 1.0,  fmt: v => v.toFixed(2), text: v => v.toFixed(2), hint: 'Size of foam lace cells. Lower = fine-grained and dry. Higher = loose bubbly clusters.' },
};

const GFX_SECTIONS = [
  { id: 'post',  label: 'Post-Processing', keys: ['exposure', 'bloomStrength', 'bloomThreshold', 'godraysDensity'] },
  { id: 'water', label: 'Water Surface',   keys: ['skyTint', 'sssIntensity', 'glitterNear', 'glitterFar'] },
  { id: 'refl',  label: 'Reflections',     keys: ['reflBlurNear', 'reflBlurFar', 'reflDistortionShore', 'contactDark', 'shadowBody'] },
  { id: 'foam',  label: 'Foam',            keys: ['foamBright', 'foamScale'] },
];

// ---------------------------------------------------------------- markup helpers
const svg = (cls, viewBox, inner) =>
  `<svg class="${cls}" viewBox="${viewBox}" aria-hidden="true" focusable="false">${inner}</svg>`;

function foilIcon(id) {
  return svg('fl-foil-svg', '0 0 48 40',
    '<path class="fl-svg-water" d="M2 23H46"/>' +
    '<path class="fl-svg-hull" d="M32 5h11a3 3 0 0 1 3 3c0 2.6-3.2 5-7.5 5S32 10.6 32 8z"/>' +
    `<path class="fl-svg-foil" d="${FOIL_PATHS[id]}"/>`);
}

function sliderRow(name) {
  const d = SLIDERS[name];
  return `
    <div class="fl-ctl">
      <div class="fl-ctl-head">
        <label for="fl-in-${name}">${d.label}</label>
        <output class="fl-badge" id="fl-out-${name}" for="fl-in-${name}"></output>
      </div>
      <input class="fl-range" type="range" id="fl-in-${name}" min="${d.min}" max="${d.max}" step="${d.step}" value="${d.value}">
      <div class="fl-ends" aria-hidden="true"><span>${d.ends[0]}</span><span>${d.ends[1]}</span></div>
    </div>`;
}

function gfxSliderRow(name) {
  const d = LOOK_SLIDERS[name];
  return `
    <div class="fl-gfx-ctl">
      <div class="fl-gfx-ctl-head">
        <label for="fl-gfx-in-${name}">${d.label}</label>
        <div class="fl-gfx-ctl-right">
          <output class="fl-badge fl-gfx-badge" id="fl-gfx-out-${name}" for="fl-gfx-in-${name}"></output>
          ${d.hint ? `<button type="button" class="fl-gfx-hint-btn" data-hint="${name}" aria-expanded="false" aria-controls="fl-gfx-hint-${name}" title="What does this affect?">▸</button>` : ''}
        </div>
      </div>
      <input class="fl-range fl-gfx-range" type="range" id="fl-gfx-in-${name}" min="${d.min}" max="${d.max}" step="${d.step}" value="${d.value}">
      ${d.hint ? `<p class="fl-gfx-hint" id="fl-gfx-hint-${name}" hidden>${d.hint}</p>` : ''}
    </div>`;
}

function gfxPanelMarkup() {
  const sections = GFX_SECTIONS.map(sec => `
    <section class="fl-gfx-sec" aria-labelledby="fl-gfx-h-${sec.id}">
      <h3 class="fl-gfx-sec-h" id="fl-gfx-h-${sec.id}">${sec.label}</h3>
      ${sec.keys.map(gfxSliderRow).join('')}
    </section>`).join('');
  return `
  <div class="fl-gfx-panel fl-glass" id="fl-gfx-panel" role="dialog" aria-label="Graphics settings" aria-modal="false" hidden>
    <div class="fl-gfx-head">
      <h2 class="fl-gfx-title">Graphics<span class="fl-gfx-title-dot">.</span></h2>
      <button type="button" class="fl-icon-btn" id="fl-gfx-close" aria-label="Close graphics panel" title="Close">
        ${svg('fl-ico', '0 0 20 20', '<path d="M5 5l10 10M15 5L5 15"/>')}
      </button>
    </div>
    <div class="fl-gfx-body">${sections}</div>
  </div>`;
}

function markup() {
  const foilBtns = FOIL_TYPES.map(id => `
      <button type="button" class="fl-foil" id="fl-foil-${id}" data-foil="${id}" aria-pressed="false">
        ${foilIcon(id)}
        <span class="fl-foil-text"><span class="fl-foil-name">${FOILS[id].name}</span><span class="fl-foil-sub">${FOIL_SUB[id] || ''}</span></span>
      </button>`).join('');
  const panelFoilBtns = FOIL_TYPES.map(id =>
    `<button type="button" class="fl-seg-btn" id="fl-pfoil-${id}" data-foil="${id}" aria-pressed="false" aria-label="${FOILS[id].name}">${id}</button>`).join('');
  const crewBtns = CREW_MODES.map(m =>
    `<button type="button" class="fl-seg-btn" id="fl-crew-${m.id}" data-mode="${m.id}" aria-pressed="false">${m.label}</button>`).join('');
  const camBtns = CAMERAS.map(c => `
      <button type="button" class="fl-cam" id="fl-cam-${c.id}" data-cam="${c.id}" aria-pressed="false" aria-label="${c.name}" title="${c.name} (press C to cycle camera views)">
        ${svg('fl-ico', '0 0 20 20', c.icon)}<span>${c.short}</span>
      </button>`).join('');

  return `
  <header class="fl-top">
    <div class="fl-switcher fl-glass" id="fl-switcher" role="group" aria-label="Foil configuration" data-roving>${foilBtns}
    </div>
    <p class="fl-foil-blurb" id="fl-foil-blurb"></p>
  </header>

  <div class="fl-hud" id="fl-hud" aria-live="polite">
    <div class="fl-hud-card fl-glass" id="fl-hud-card" hidden>
      <span class="fl-chip" id="fl-hud-chip"></span>
      <h2 class="fl-hud-title" id="fl-hud-title"></h2>
      <p class="fl-hud-text" id="fl-hud-text"></p>
    </div>
  </div>

  <div class="fl-toast-wrap" role="status" aria-live="polite">
    <div class="fl-toast fl-glass" id="fl-toast" hidden></div>
  </div>

  <aside class="fl-panel" id="fl-panel" aria-label="Simulator controls">
    <button type="button" class="fl-pill fl-glass" id="fl-pill" aria-expanded="false" aria-controls="fl-panel-body">
      ${svg('fl-ico', '0 0 20 20', '<path d="M3 6h7.5M15.5 6H17M3 14h1.5M9.5 14H17"/><circle cx="13" cy="6" r="2.3"/><circle cx="7" cy="14" r="2.3"/>')}
      <span class="fl-pill-label">Controls</span>
      <span class="fl-pill-sum" id="fl-pill-sum"></span>
    </button>

    <div class="fl-panel-body fl-glass" id="fl-panel-body">
      <div class="fl-panel-head">
        <div>
          <p class="fl-eyebrow" id="fl-eyebrow-boat">Hobie 14 Turbo</p>
          <h2 class="fl-panel-title">Foil Lab</h2>
        </div>
        <button type="button" class="fl-icon-btn" id="fl-collapse" aria-expanded="true" aria-controls="fl-panel-body" aria-label="Collapse controls" title="Collapse">
          ${svg('fl-ico fl-chev', '0 0 20 20', '<path d="M7 5l5 5-5 5"/>')}
        </button>
      </div>
      <p class="fl-driven" id="fl-driven" hidden><i aria-hidden="true"></i><span id="fl-driven-text">${DRIVEN_TEXT.demo}</span></p>

      <div class="fl-scroll">
        <section class="fl-sec" aria-labelledby="fl-h-boat">
          <h3 class="fl-sec-h" id="fl-h-boat">Boat</h3>
          <div class="fl-seg fl-seg-boat" role="group" aria-labelledby="fl-h-boat" data-roving>${BOAT_CLASS_IDS.map(id =>
            `<button type="button" class="fl-seg-btn" id="fl-boat-${id}" data-boat="${id}" aria-pressed="${id === 'hobie'}" title="${BOAT_CLASSES[id].name}: ${BOAT_CLASSES[id].sub}">${BOAT_CLASSES[id].short}</button>`).join('')}</div>
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-foil">
          <h3 class="fl-sec-h" id="fl-h-foil">Foil design</h3>
          <div class="fl-seg" role="group" aria-labelledby="fl-h-foil" data-roving>${panelFoilBtns}</div>
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-demo">
          <h3 class="fl-sec-h" id="fl-h-demo">Takeoff demo</h3>
          <div class="fl-btn-row">
            <button type="button" class="fl-btn fl-btn-primary" id="fl-demo-play">
              ${svg('fl-ico', '0 0 20 20', '<path class="fl-fill" d="M6 4.5v11l9-5.5z"/>')}<span id="fl-demo-play-label">Play</span>
            </button>
            <button type="button" class="fl-btn" id="fl-demo-reset">
              ${svg('fl-ico', '0 0 20 20', '<path d="M4.5 10a5.5 5.5 0 1 0 1.7-4"/><path d="M5.5 2.8v3.6h3.6"/>')}<span>Reset</span>
            </button>
          </div>
          <ol class="fl-pips" id="fl-pips" aria-label="Demo stages"></ol>
          <p class="fl-demo-status" id="fl-demo-status"></p>
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-wind">
          <h3 class="fl-sec-h" id="fl-h-wind">Wind &amp; heading</h3>
          ${sliderRow('tws')}
          ${sliderRow('twa')}
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-cond">
          <h3 class="fl-sec-h" id="fl-h-cond">Conditions</h3>
          <div class="fl-seg" role="group" aria-label="Time of day" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-tod-night" data-tod="night" aria-pressed="true">Night</button>
            <button type="button" class="fl-seg-btn" id="fl-tod-day" data-tod="day" aria-pressed="false">Day</button>
          </div>
          <div class="fl-seg" role="group" aria-label="Water" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-sea-calm" data-sea="calm" aria-pressed="true">Calm</button>
            <button type="button" class="fl-seg-btn" id="fl-sea-chop" data-sea="chop" aria-pressed="false">Chop</button>
          </div>
          <div class="fl-seg" role="group" aria-label="Water style" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-water-firewatch" data-water="firewatch" aria-pressed="false" title="Firewatch water: palette body colours, sky horizon at grazing angles">Firewatch</button>
            <button type="button" class="fl-seg-btn" id="fl-water-classic" data-water="classic" aria-pressed="true" title="Classic water: the green see-through body, lit by the firewatch sun">Classic</button>
          </div>
          <div class="fl-seg" role="group" aria-label="Helm" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-helm-auto" data-helm="auto" aria-pressed="false" title="Autopilot sails the shoreline loop: NIC, City Park, the Resort, gybe, and back">Auto loop</button>
            <button type="button" class="fl-seg-btn" id="fl-helm-manual" data-helm="manual" aria-pressed="true">Manual</button>
          </div>
          <p class="fl-helm-status" id="fl-helm-status" hidden></p>
          <div class="fl-seg" role="group" aria-label="Assists" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-assist-full" data-assist="full" aria-pressed="false" title="Full: the crew trims the sheets, moves the weight, sets the foil rake and dumps the main in a gust; quick reset after a capsize">Full</button>
            <button type="button" class="fl-seg-btn" id="fl-assist-sport" data-assist="sport" aria-pressed="true" title="Sport: the crew still moves the weight and dumps the main in a gust; you trim the sheets (W/S) and steer">Sport</button>
            <button type="button" class="fl-seg-btn" id="fl-assist-sim" data-assist="sim" aria-pressed="false" title="Sim: you steer, trim, move the crew and set the rake; the crew only dumps the main as a last resort">Sim</button>
          </div>
          <div class="fl-seg" role="group" aria-label="Wind" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-wind-steady" data-wind="steady" aria-pressed="true" title="Steady wind">Steady</button>
            <button type="button" class="fl-seg-btn" id="fl-wind-gusty" data-wind="gusty" aria-pressed="false" title="Puffs about 25 % over the mean wind drift down the lake">Gusty</button>
            <button type="button" class="fl-seg-btn" id="fl-wind-shifty" data-wind="shifty" aria-pressed="false" title="Puffs plus slow shifts of up to about 10°">Shifty</button>
          </div>
          <div class="fl-qrow">
            <span class="fl-q-k" id="fl-q-k">Quality</span>
            <div class="fl-seg fl-seg-q" role="group" aria-labelledby="fl-q-k" data-roving>
              <button type="button" class="fl-seg-btn" id="fl-q-auto" data-q="auto" aria-pressed="true">Auto</button>
              <button type="button" class="fl-seg-btn" id="fl-q-ultra" data-q="ultra" aria-pressed="false" title="Desktop / laptop: fantasy maps get sky lighting, contact foam, height mist, HDR glow">Ultra</button>
              <button type="button" class="fl-seg-btn" id="fl-q-high" data-q="high" aria-pressed="false" title="Full desktop look: planar reflections, bloom, sharp shadows">High</button>
              <button type="button" class="fl-seg-btn" id="fl-q-mobile" data-q="mobile" aria-pressed="false" title="Lighter: no planar reflections or bloom, smaller shadow map, lower pixel ratio">Mobile</button>
            </div>
          </div>
          <div class="fl-qrow">
            <span class="fl-q-k" id="fl-style-k">Style</span>
            <div class="fl-seg fl-seg-q" role="group" aria-labelledby="fl-style-k" data-roving>
              <button type="button" class="fl-seg-btn" id="fl-style-default" data-style="default" aria-pressed="true" title="The standard look">Default</button>
              <button type="button" class="fl-seg-btn" id="fl-style-stylized" data-style="stylized" aria-pressed="false" title="Fantasy maps: Firewatch-style painted fog ramps, matte light, coloured shadows, art filter (reloads; not on Mobile)">Stylized</button>
            </div>
          </div>
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-scene">
          <h3 class="fl-sec-h" id="fl-h-scene">Scene</h3>
          <label class="fl-qrow"><span class="fl-q-k">Sky</span><select class="fl-select" id="fl-sel-sky">${SKY_OPTS.map(o => `<option value="${o}">${o[0].toUpperCase() + o.slice(1)}</option>`).join('')}</select></label>
          <label class="fl-qrow"><span class="fl-q-k">Lake</span><select class="fl-select" id="fl-sel-lake"><optgroup label="Lakes, harbours &amp; ocean">${Object.keys(AREAS).map(o => `<option value="${o}"${o === AREA_ID && !fantasyFromURL() ? ' selected' : ''}>${AREAS[o].name}</option>`).join('')}</optgroup><optgroup label="Fantasy &amp; Mystical">${FANTASY_MAPS.map(m => `<option value="fantasy:${m.id}"${m.id === fantasyFromURL() ? ' selected' : ''}>${m.name}</option>`).join('')}</optgroup></select></label>
          <label class="fl-qrow"><span class="fl-q-k">Water</span><select class="fl-select" id="fl-sel-water">${Object.keys(WATER_OPTS).map(o => `<option value="${o}">${WATER_OPTS[o]}</option>`).join('')}</select></label>
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-trim">
          <h3 class="fl-sec-h" id="fl-h-trim">Trim</h3>
          ${sliderRow('mainSheet')}
          ${sliderRow('jibSheet')}
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-crew">
          <h3 class="fl-sec-h" id="fl-h-crew">Crew weight position</h3>
          ${sliderRow('crewX')}
          <div class="fl-seg" role="group" aria-label="Crew position" data-roving>${crewBtns}</div>
        </section>

        <section class="fl-sec" aria-labelledby="fl-h-rake">
          <h3 class="fl-sec-h" id="fl-h-rake">Foil rake</h3>
          ${sliderRow('rake')}
          <div class="fl-seg" role="group" aria-label="Rake in flight (Manual)" data-roving>
            <button type="button" class="fl-seg-btn" id="fl-rake-auto" data-autorake="on" aria-pressed="true" title="Once flying, take rake off as the boat speeds up (the T foil keeps fixed rake)">Auto rake</button>
            <button type="button" class="fl-seg-btn" id="fl-rake-fixed" data-autorake="off" aria-pressed="false" title="Fly on the slider's rake">Fixed rake</button>
          </div>
        </section>
      </div>
    </div>
  </aside>

  ${gfxPanelMarkup()}

  <div class="fl-dock">
    <button type="button" class="fl-gfx-btn fl-glass" id="fl-gfx-btn" aria-pressed="false" title="Graphics settings">
      ${svg('fl-ico', '0 0 20 20', '<circle cx="10" cy="10" r="2.5"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"/>')}
      <span>GFX</span>
    </button>
    <div class="fl-cams fl-glass" id="fl-cams" role="group" aria-label="Camera" data-roving>${camBtns}
      <span class="fl-cam-key" title="Press C to cycle camera views" aria-label="Press C to cycle camera views">C</span>
    </div>

    <section class="fl-telemetry fl-glass" id="fl-telemetry" aria-label="Telemetry">
      <div class="fl-t">
        <span class="fl-t-k">Speed</span>
        <span class="fl-t-v"><b id="fl-t-speed">0.0</b><small>kt</small></span>
      </div>
      <div class="fl-t">
        <span class="fl-t-k">Ride <span class="fl-tchip" id="fl-t-ridechip" hidden></span></span>
        <span class="fl-t-v"><b id="fl-t-ride">0</b><small>cm</small></span>
      </div>
      <div class="fl-t">
        <span class="fl-t-k">Pitch / Roll</span>
        <span class="fl-t-v"><b id="fl-t-pitch">0.0</b><small>°</small><i class="fl-t-sep">/</i><b id="fl-t-roll">0.0</b><small>°</small></span>
      </div>
      <div class="fl-t fl-t-lift" id="fl-t-liftcell">
        <span class="fl-t-k">Lift / weight</span>
        <span class="fl-t-v"><b id="fl-t-lift">0</b><small>%</small><small class="fl-t-vent" aria-hidden="true">vent</small></span>
        <span class="fl-liftbar" aria-hidden="true"><i id="fl-t-liftfill"></i><b style="left:${(100 / LIFT_BAR_MAX) * 100}%"></b></span>
        <span class="fl-t-sub" id="fl-t-rake"></span>
      </div>
      <div class="fl-t fl-t-helm">
        <span class="fl-t-k">Helm / Wind</span>
        <span class="fl-t-v"><b id="fl-t-rud">0</b><small>°</small><i class="fl-t-sep">/</i><b id="fl-t-wind">0.0</b><small>kt</small></span>
        <span class="fl-t-sub" id="fl-t-windsub"></span>
      </div>
      <div class="fl-t fl-t-spark">
        <span class="fl-t-k">Ride · 10 s</span>
        <canvas id="fl-t-spark" width="96" height="28" role="img" aria-label="Ride height over the last 10 seconds"></canvas>
      </div>
    </section>
  </div>`;
}

// ---------------------------------------------------------------- createUI
export function createUI(root, handlers = {}) {
  if (!root) throw new Error('createUI: root element is required');
  const doc = root.ownerDocument || globalThis.document;
  const win = doc.defaultView || globalThis;

  const call = (name, ...args) => {
    const fn = handlers[name];
    if (typeof fn !== 'function') return;
    try { fn(...args); } catch (err) { console.error(`[ui] ${name} handler failed`, err); }
  };

  const mq = q => { try { return win.matchMedia ? win.matchMedia(q) : null; } catch { return null; } };
  const mqMobile = mq('(max-width: 720px)');
  const mqReduce = mq('(prefers-reduced-motion: reduce)');
  const reduced = () => !!(mqReduce && mqReduce.matches);
  const raf = typeof win.requestAnimationFrame === 'function'
    ? cb => win.requestAnimationFrame(cb) : cb => setTimeout(() => cb(Date.now()), 16);
  const now = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());

  // ---- state
  const state = {
    controls: Object.fromEntries(Object.entries(SLIDERS).map(([k, d]) => [k, d.value])),
    look: Object.fromEntries(Object.entries(LOOK_SLIDERS).map(([k, d]) => [k, d.value])),
    foil: FOIL_TYPES.includes('J') ? 'J' : FOIL_TYPES[0],
    camera: 'follow',
    demo: 'idle',
    driven: false,
    drivenKind: 'demo',
    helm: 'manual',
    helmStatus: '',
    assist: 'sport',
    wind: 'steady',
    stage: null,
    stageCount: DEFAULT_STAGES.length,
    stageTitles: DEFAULT_STAGES.slice(),
    collapsed: false,
    tod: 'night',
    sea: 'calm',
    water: 'classic',
    quality: 'auto', qualityTier: 'high', style: 'default',
    autoRake: true,
  };
  state.controls.crewMode = 'hike';

  // ---- build
  // look pass 01: one UI per root. If a UI already lives here (a second start()), take it down first, so its
  // listeners and timers go too and only one HUD and one set of camera buttons can ever exist
  if (root.__flUI && typeof root.__flUI.destroy === 'function') { try { root.__flUI.destroy(); } catch (e) { /* already gone */ } }
  root.classList.add('fl-ui');
  root.innerHTML = markup();
  const $ = id => {
    const n = root.querySelector('#' + id);
    if (!n) throw new Error(`[ui] missing #${id}`);
    return n;
  };

  const el = {
    blurb: $('fl-foil-blurb'),
    hudCard: $('fl-hud-card'), hudChip: $('fl-hud-chip'), hudTitle: $('fl-hud-title'), hudText: $('fl-hud-text'),
    toast: $('fl-toast'),
    panel: $('fl-panel'), pill: $('fl-pill'), pillSum: $('fl-pill-sum'), body: $('fl-panel-body'),
    collapse: $('fl-collapse'), driven: $('fl-driven'), drivenText: $('fl-driven-text'),
    helmStatus: $('fl-helm-status'),
    play: $('fl-demo-play'), playLabel: $('fl-demo-play-label'), reset: $('fl-demo-reset'),
    pips: $('fl-pips'), demoStatus: $('fl-demo-status'),
    tele: $('fl-telemetry'), speed: $('fl-t-speed'), ride: $('fl-t-ride'), rideChip: $('fl-t-ridechip'),
    pitch: $('fl-t-pitch'), roll: $('fl-t-roll'), lift: $('fl-t-lift'), liftFill: $('fl-t-liftfill'),
    liftCell: $('fl-t-liftcell'), spark: $('fl-t-spark'), rake: $('fl-t-rake'),
    rud: $('fl-t-rud'), wind: $('fl-t-wind'), windSub: $('fl-t-windsub'),
  };
  const foilBtns = FOIL_TYPES.map(id => $(`fl-foil-${id}`));
  const panelFoilBtns = FOIL_TYPES.map(id => $(`fl-pfoil-${id}`));
  const crewBtns = CREW_MODE_IDS.map(id => $(`fl-crew-${id}`));
  const todBtns = ['night', 'day'].map(id => $(`fl-tod-${id}`));
  const seaBtns = ['calm', 'chop'].map(id => $(`fl-sea-${id}`));
  const waterBtns = ['firewatch', 'classic'].map(id => $(`fl-water-${id}`));
  const helmBtns = ['auto', 'manual'].map(id => $(`fl-helm-${id}`));
  const assistBtns = ['full', 'sport', 'sim'].map(id => $(`fl-assist-${id}`));
  const windBtns = ['steady', 'gusty', 'shifty'].map(id => $(`fl-wind-${id}`));
  const qBtns = ['auto', 'ultra', 'high', 'mobile'].map(id => $(`fl-q-${id}`));
  const styleBtns = ['default', 'stylized'].map(id => $(`fl-style-${id}`));
  const rakeBtns = ['auto', 'fixed'].map(id => $(`fl-rake-${id}`));
  const camBtns = CAMERA_IDS.map(id => $(`fl-cam-${id}`));
  const sliders = {};
  for (const name of Object.keys(SLIDERS)) sliders[name] = { input: $(`fl-in-${name}`), out: $(`fl-out-${name}`) };
  const lookSliderEls = {};
  for (const name of Object.keys(LOOK_SLIDERS)) lookSliderEls[name] = { input: $(`fl-gfx-in-${name}`), out: $(`fl-gfx-out-${name}`) };
  const gfxPanel = $('fl-gfx-panel');
  const gfxBtn = $('fl-gfx-btn');
  const gfxClose = $('fl-gfx-close');

  const cleanups = [];
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); cleanups.push(() => node.removeEventListener(type, fn, opts)); };
  const setPressed = (btns, match) => { for (const b of btns) b.setAttribute('aria-pressed', String(match(b))); };

  // ---- renderers
  function renderSlider(name) {
    const d = SLIDERS[name], s = sliders[name], v = state.controls[name];
    if (Number(s.input.value) !== v) s.input.value = String(v);
    const p = ((v - d.min) / (d.max - d.min)) * 100;
    const z = d.zero === undefined ? 0 : ((d.zero - d.min) / (d.max - d.min)) * 100;
    s.input.style.setProperty('--a', `${Math.min(p, z)}%`);
    s.input.style.setProperty('--b', `${Math.max(p, z)}%`);
    s.out.textContent = d.fmt(v);
    s.input.setAttribute('aria-valuetext', d.text(v));
  }
  function renderLookSlider(name) {
    const d = LOOK_SLIDERS[name], s = lookSliderEls[name], v = state.look[name];
    if (Number(s.input.value) !== v) s.input.value = String(v);
    const p = ((v - d.min) / (d.max - d.min)) * 100;
    s.input.style.setProperty('--a', '0%');
    s.input.style.setProperty('--b', `${p}%`);
    s.out.textContent = d.fmt(v);
    s.input.setAttribute('aria-valuetext', d.text(v));
  }
  function renderCrewMode() { setPressed(crewBtns, b => b.dataset.mode === state.controls.crewMode); }
  function renderFoil() {
    const match = b => b.dataset.foil === state.foil;
    setPressed(foilBtns, match);
    setPressed(panelFoilBtns, match);
    el.blurb.textContent = (FOILS[state.foil] && FOILS[state.foil].blurb) || '';
    renderPill();
  }
  function renderCamera() { setPressed(camBtns, b => b.dataset.cam === state.camera); }
  function renderPill() {
    const tag = state.driven ? (state.drivenKind === 'auto' ? ' · auto' : ' · demo') : '';
    el.pillSum.textContent = `${state.controls.tws.toFixed(1)} kt · ${state.foil} foil${tag}`;
  }

  function renderDemo() {
    const s = state.demo;
    el.play.setAttribute('aria-disabled', String(s === 'playing'));
    el.playLabel.textContent = s === 'playing' ? 'Playing' : s === 'done' ? 'Replay' : 'Play';
    el.panel.dataset.demo = s;
    renderPips();
  }

  function renderPips() {
    const count = Math.max(1, state.stageCount | 0);
    if (el.pips.children.length !== count) {
      el.pips.innerHTML = '';
      for (let i = 0; i < count; i++) el.pips.appendChild(doc.createElement('li'));
    }
    const idx = state.demo === 'done' ? count : state.stage ? state.stage.index : -1;
    Array.from(el.pips.children).forEach((li, i) => {
      li.className = i < idx ? 'is-done' : i === idx ? 'is-current' : '';
      const title = state.stageTitles[i] || `Stage ${i + 1}`;
      li.textContent = title;           // visually hidden by CSS; keeps the list readable for screen readers
      if (i === idx) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    let status;
    if (state.demo === 'done') status = 'Demo complete. Steady flight reached.';
    else if (state.stage && idx >= 0) status = `Stage ${idx + 1} of ${count} · ${state.stage.title || state.stageTitles[idx] || ''}`;
    else status = `${count} stages: ${state.stageTitles.slice(0, count).join(' → ')}`;
    el.demoStatus.textContent = status;
  }

  // ---- collapse
  function readStored() {
    try {
      const v = win.localStorage && win.localStorage.getItem(STORE_KEY);
      if (v === '1') return true;
      if (v === '0') return false;
    } catch { /* storage blocked */ }
    return !!(mqMobile && mqMobile.matches);    // default: open on desktop, closed on phones
  }
  function setCollapsed(c, { focus = false, persist = true } = {}) {
    state.collapsed = !!c;
    root.classList.toggle('is-collapsed', state.collapsed);
    el.body.hidden = state.collapsed;
    el.pill.hidden = !state.collapsed;
    el.collapse.setAttribute('aria-expanded', String(!state.collapsed));
    if (persist) { try { win.localStorage && win.localStorage.setItem(STORE_KEY, state.collapsed ? '1' : '0'); } catch { /* ignore */ } }
    if (focus) (state.collapsed ? el.pill : el.collapse).focus();
  }

  // ---- HUD
  let hudTimer = 0;
  function applyStageText(st) {
    el.hudChip.textContent = `${st.index + 1} / ${st.count}`;
    el.hudTitle.textContent = st.title || '';
    el.hudText.textContent = st.text || '';
  }
  function showStage(st) {
    clearTimeout(hudTimer);
    if (!st) {
      if (reduced()) { el.hudCard.hidden = true; return; }
      el.hudCard.classList.add('is-out');
      hudTimer = setTimeout(() => { el.hudCard.hidden = true; el.hudCard.classList.remove('is-out'); }, 220);
      return;
    }
    if (el.hudCard.hidden || reduced()) {
      applyStageText(st);
      el.hudCard.classList.remove('is-out');
      el.hudCard.hidden = false;
      return;
    }
    el.hudCard.classList.add('is-out');
    hudTimer = setTimeout(() => { applyStageText(st); el.hudCard.classList.remove('is-out'); }, 200);
  }

  // ---- toast
  let toastTimer = 0;
  function toast(text, opts = {}) {
    clearTimeout(toastTimer);
    if (!text) { el.toast.hidden = true; return; }
    el.toast.textContent = text;
    el.toast.dataset.tone = opts.tone || (/ventilat|breach|capsiz/i.test(text) ? 'bad' : 'info');
    el.toast.hidden = false;
    el.toast.classList.remove('is-in');
    void el.toast.offsetWidth;          // restart the entry animation
    el.toast.classList.add('is-in');
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, opts.ms || 3600);
  }

  // ---- telemetry
  const last = {};
  const put = (node, key, text) => { if (last[key] !== text) { last[key] = text; node.textContent = text; } };
  const flag = (node, key, cls, onoff) => { const k = key + cls; if (last[k] !== onoff) { last[k] = onoff; node.classList.toggle(cls, onoff); } };
  const samples = [];
  let sparkQueued = false, sparkLast = 0;

  function setTelemetry(t = {}) {
    if (Number.isFinite(t.speedKt)) put(el.speed, 'speed', Math.max(0, t.speedKt).toFixed(1));
    if (Number.isFinite(t.rideCm)) {
      const r = Math.round(t.rideCm);
      put(el.ride, 'ride', r < 0 ? MINUS + Math.abs(r) : String(r));
      samples.push({ t: now(), v: t.rideCm });
      queueSpark();
    }
    if (Number.isFinite(t.pitchDeg)) put(el.pitch, 'pitch', signed(t.pitchDeg, 1));
    if (Number.isFinite(t.rollDeg)) put(el.roll, 'roll', signed(t.rollDeg, 1));
    if (Number.isFinite(t.liftPct)) {
      put(el.lift, 'lift', String(Math.max(0, Math.round(t.liftPct))));
      const w = Math.max(0, Math.min(1, t.liftPct / LIFT_BAR_MAX)) * 100;
      const ws = `${w.toFixed(1)}%`;
      if (last.liftW !== ws) { last.liftW = ws; el.liftFill.style.width = ws; }
      flag(el.liftCell, 'lc', 'is-over', t.liftPct > 100);
    }
    if (t.ventilating !== undefined) flag(el.liftCell, 'lc', 'is-vent', !!t.ventilating);
    if (t.flying !== undefined) flag(el.tele, 'tl', 'is-flying', !!t.flying);
    // rake actually in use (fix list step 2), "auto" when the flight-rake schedule is driving it
    // helm and wind (dynamic yaw): rudder angle (+ = bow to port), wind at the mast, puff / lull / shift
    if (Number.isFinite(t.rudderDeg) && el.rud) put(el.rud, 'rud', signed(t.rudderDeg, 0));
    if (Number.isFinite(t.windKt) && el.wind) put(el.wind, 'wind', t.windKt.toFixed(1));
    if (el.windSub && (Number.isFinite(t.puff) || Number.isFinite(t.shiftDeg))) {
      const pf = t.puff > 0.35 ? 'puff' : t.puff < -0.25 ? 'lull' : '';
      const sh = Math.abs(t.shiftDeg) >= 1 ? `shift ${signed(t.shiftDeg, 0)}°` : '';
      put(el.windSub, 'windsub', [pf, sh].filter(Boolean).join(' · '));
    }
    if (Number.isFinite(t.rakeDeg)) put(el.rake, 'rake', `rake ${minus(t.rakeDeg.toFixed(1))}°${t.autoRake ? ' · auto' : ''}`);
    // ride chip from the hull clearance (out.flight, fix list step 4): < 0.05 "in water", up to 0.99 "skimming",
    // above that "flying". Without a flight value it falls back to the old ride / flying test.
    const rideNow = Number.isFinite(t.rideCm) ? t.rideCm : last.rideRaw;
    if (Number.isFinite(t.rideCm)) last.rideRaw = t.rideCm;
    const flying = t.flying !== undefined ? !!t.flying : !!last.flyingRaw;
    if (t.flying !== undefined) last.flyingRaw = !!t.flying;
    if (Number.isFinite(t.flight)) last.flightRaw = t.flight;
    const fl = last.flightRaw;
    const chip = Number.isFinite(fl)
      ? (fl < 0.05 ? 'in water' : fl > 0.99 ? 'flying' : 'skimming')
      : Number.isFinite(rideNow) && rideNow < 0 ? 'in water' : flying ? 'flying' : '';
    if (last.chip !== chip) {
      last.chip = chip;
      el.rideChip.textContent = chip;
      el.rideChip.hidden = !chip;
      el.rideChip.dataset.kind = chip === 'flying' ? 'fly' : chip === 'skimming' ? 'skim' : 'wet';
    }
  }

  function queueSpark() {
    if (sparkQueued) return;
    sparkQueued = true;
    raf(() => {
      sparkQueued = false;
      const tNow = now();
      if (tNow - sparkLast < 66) { queueSpark(); return; }   // ~15 Hz is plenty
      sparkLast = tNow;
      drawSpark(tNow);
    });
  }

  function drawSpark(tNow) {
    const c = el.spark;
    const cutoff = tNow - SPARK_WINDOW_MS;
    while (samples.length && samples[0].t < cutoff) samples.shift();
    if (samples.length > 1200) samples.splice(0, samples.length - 1200);
    const cssW = c.clientWidth || 96, cssH = c.clientHeight || 28;
    if (!cssW || !cssH) return;                          // hidden (mobile)
    const dpr = Math.min(2, win.devicePixelRatio || 1);
    const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const g = c.getContext && c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, W, H);
    if (samples.length < 2) return;
    let lo = Infinity, hi = -Infinity;
    for (const s of samples) { if (s.v < lo) lo = s.v; if (s.v > hi) hi = s.v; }
    if (hi - lo < 20) { const m = (hi + lo) / 2; lo = m - 10; hi = m + 10; }
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const pY = 2 * dpr;
    const y = v => pY + (1 - (v - lo) / (hi - lo)) * (H - 2 * pY);
    const x = t => ((t - cutoff) / SPARK_WINDOW_MS) * W;
    if (lo < 0 && hi > 0) {                              // calm-water line
      g.strokeStyle = 'rgba(120,170,220,.45)';
      g.lineWidth = dpr;
      g.setLineDash([3 * dpr, 3 * dpr]);
      g.beginPath(); g.moveTo(0, y(0)); g.lineTo(W, y(0)); g.stroke();
      g.setLineDash([]);
    }
    g.strokeStyle = '#E67E22';
    g.lineWidth = 1.5 * dpr;
    g.lineJoin = 'round';
    g.beginPath();
    samples.forEach((s, i) => (i ? g.lineTo(x(s.t), y(s.v)) : g.moveTo(x(s.t), y(s.v))));
    g.stroke();
    const e = samples[samples.length - 1];
    g.fillStyle = '#EDE8DC';
    g.beginPath(); g.arc(x(e.t), y(e.v), 2 * dpr, 0, Math.PI * 2); g.fill();
  }

  // ---- events
  for (const [name, s] of Object.entries(sliders)) {
    on(s.input, 'input', () => {
      const v = Number(s.input.value);
      if (!Number.isFinite(v)) return;
      state.controls[name] = v;
      renderSlider(name);
      if (name === 'tws') renderPill();
      call('onControl', name, v);
    });
  }
  for (const [name, s] of Object.entries(lookSliderEls)) {
    on(s.input, 'input', () => {
      const v = Number(s.input.value);
      if (!Number.isFinite(v)) return;
      state.look[name] = v;
      renderLookSlider(name);
      call('onLook', name, v);
    });
  }
  for (const name of Object.keys(LOOK_SLIDERS)) renderLookSlider(name);

  // GFX panel open / close
  function setGfxOpen(open) {
    gfxPanel.hidden = !open;
    gfxBtn.setAttribute('aria-pressed', String(open));
  }
  on(gfxBtn, 'click', () => setGfxOpen(gfxPanel.hidden));
  on(gfxClose, 'click', () => setGfxOpen(false));
  on(root, 'keydown', e => { if (e.key === 'Escape' && !gfxPanel.hidden) setGfxOpen(false); });

  // hint toggles
  on(gfxPanel, 'click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('.fl-gfx-hint-btn') : null;
    if (!btn) return;
    const name = btn.dataset.hint;
    const hintEl = name && root.querySelector(`#fl-gfx-hint-${name}`);
    if (!hintEl) return;
    const open = hintEl.hidden;
    hintEl.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? '▾' : '▸';
  });
  for (const b of crewBtns) on(b, 'click', () => {
    const mode = b.dataset.mode;
    state.controls.crewMode = mode;
    renderCrewMode();
    call('onControl', 'crewMode', mode);
  });
  const renderConditions = () => {
    setPressed(todBtns, b => b.dataset.tod === state.tod);
    setPressed(seaBtns, b => b.dataset.sea === state.sea);
  };
  const selSky = $('fl-sel-sky'), selWater = $('fl-sel-water'), selLake = $('fl-sel-lake');
  on(selLake, 'change', () => call('onScene', 'lake', selLake.value));
  on(selSky, 'change', () => call('onScene', 'sky', selSky.value));
  on(selWater, 'change', () => call('onScene', 'water', selWater.value));
  for (const b of todBtns) on(b, 'click', () => {
    if (b.dataset.tod === state.tod) return;
    state.tod = b.dataset.tod; renderConditions(); call('onTimeOfDay', state.tod);
  });
  const renderHelm = () => {
    setPressed(helmBtns, b => b.dataset.helm === state.helm);
    el.helmStatus.hidden = !state.helmStatus;   // pass 5: Manual shows its power / keys line too
    if (el.helmStatus.textContent !== state.helmStatus) el.helmStatus.textContent = state.helmStatus;
  };
  for (const b of helmBtns) on(b, 'click', () => {
    if (b.dataset.helm === state.helm) return;
    state.helm = b.dataset.helm; renderHelm(); call('onHelm', state.helm);
  });
  const renderAssist = () => { setPressed(assistBtns, b => b.dataset.assist === state.assist); setPressed(windBtns, b => b.dataset.wind === state.wind); };
  for (const b of assistBtns) on(b, 'click', () => {
    if (b.dataset.assist === state.assist) return;
    state.assist = b.dataset.assist; renderAssist(); call('onAssist', state.assist);
  });
  for (const b of windBtns) on(b, 'click', () => {
    if (b.dataset.wind === state.wind) return;
    state.wind = b.dataset.wind; renderAssist(); call('onWind', state.wind);
  });
  renderAssist();
  for (const b of seaBtns) on(b, 'click', () => {
    if (b.dataset.sea === state.sea) return;
    state.sea = b.dataset.sea; renderConditions(); call('onSea', state.sea);
  });
  const renderWater = () => setPressed(waterBtns, b => b.dataset.water === state.water);
  for (const b of waterBtns) on(b, 'click', () => {
    if (b.dataset.water === state.water) return;
    state.water = b.dataset.water; renderWater(); call('onWater', state.water);
  });
  renderWater();
  const renderQuality = () => {
    setPressed(qBtns, b => b.dataset.q === state.quality);
    qBtns[0].title = `Pick for this device (now ${state.qualityTier === 'mobile' ? 'Mobile' : state.qualityTier === 'ultra' ? 'Ultra' : 'High'})`;
  };
  for (const b of qBtns) on(b, 'click', () => {
    if (b.dataset.q === state.quality) return;
    state.quality = b.dataset.q; renderQuality(); call('onQuality', state.quality);
  });
  renderQuality();
  const renderStyle = () => setPressed(styleBtns, b => b.dataset.style === state.style);
  for (const b of styleBtns) on(b, 'click', () => {
    if (b.dataset.style === state.style) return;
    state.style = b.dataset.style; renderStyle(); call('onStyle', state.style);
  });
  renderStyle();
  const renderAutoRake = () => setPressed(rakeBtns, b => (b.dataset.autorake === 'on') === state.autoRake);
  for (const b of rakeBtns) on(b, 'click', () => {
    const v = b.dataset.autorake === 'on';
    if (v === state.autoRake) return;
    state.autoRake = v; renderAutoRake(); call('onAutoRake', v);
  });
  renderAutoRake();
  // boat class (Hobie / ILCA / AC75 / AC50): the foil-design buttons only apply to the Hobie, so they hide for the others
  const boatBtns = BOAT_CLASS_IDS.map(id => $(`fl-boat-${id}`)).filter(Boolean);
  state.boat = 'hobie';
  const renderBoat = () => {
    setPressed(boatBtns, b => b.dataset.boat === state.boat);
    const eb = $('fl-eyebrow-boat'); if (eb) eb.textContent = (BOAT_CLASSES[state.boat] || BOAT_CLASSES.hobie).name;
    const hobie = state.boat === 'hobie', fs = $('fl-h-foil'), sw = $('fl-switcher');
    if (fs && fs.parentElement) fs.parentElement.hidden = !hobie;
    if (sw) sw.hidden = !hobie;
    if (el.blurb) el.blurb.hidden = !hobie;
  };
  for (const b of boatBtns) on(b, 'click', () => {
    if (b.dataset.boat === state.boat) return;
    state.boat = b.dataset.boat; renderBoat(); call('onBoatClass', state.boat);
  });
  for (const b of [...foilBtns, ...panelFoilBtns]) on(b, 'click', () => {
    const id = b.dataset.foil;
    if (id === state.foil) return;
    state.foil = id;
    renderFoil();
    call('onFoil', id);
  });
  for (const b of camBtns) on(b, 'click', () => {
    state.camera = b.dataset.cam;
    renderCamera();
    call('onCamera', state.camera);
  });
  on(el.play, 'click', () => {
    if (state.demo === 'playing') return;
    state.demo = 'playing';
    renderDemo();
    call('onDemoPlay');
  });
  on(el.reset, 'click', () => {
    state.demo = 'idle';
    state.stage = null;
    renderDemo();
    showStage(null);
    call('onDemoReset');
  });
  on(el.pill, 'click', () => setCollapsed(false, { focus: true }));
  on(el.collapse, 'click', () => setCollapsed(true, { focus: true }));
  on(el.panel, 'keydown', e => {
    if (e.key === 'Escape' && !state.collapsed && mqMobile && mqMobile.matches) {
      e.preventDefault();
      setCollapsed(true, { focus: true });
    }
  });
  // Arrow keys move focus inside button groups (Enter / Space activates).
  on(root, 'keydown', e => {
    const keys = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Home: -Infinity, End: Infinity };
    if (!(e.key in keys)) return;
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    const group = btn && btn.parentElement && btn.parentElement.hasAttribute('data-roving') ? btn.parentElement : null;
    if (!group) return;
    const items = Array.from(group.querySelectorAll('button'));
    const i = items.indexOf(btn), d = keys[e.key];
    const j = d === -Infinity ? 0 : d === Infinity ? items.length - 1 : (i + d + items.length) % items.length;
    e.preventDefault();
    items[j].focus();
  });

  // ---- initial paint
  for (const name of Object.keys(SLIDERS)) renderSlider(name);
  renderCrewMode();
  renderFoil();
  renderCamera();
  renderHelm();
  renderDemo();
  setCollapsed(readStored(), { persist: false });

  // ---- api
  const api = {
    setControls(partial = {}) {
      for (const [k, raw] of Object.entries(partial)) {
        if (k === 'crewMode') {
          if (CREW_MODE_IDS.includes(raw) && raw !== state.controls.crewMode) { state.controls.crewMode = raw; renderCrewMode(); }
          continue;
        }
        if (k === 'foil') { api.setFoil(raw); continue; }
        const d = SLIDERS[k];
        const v = Number(raw);
        if (!d || !Number.isFinite(v)) continue;
        const c = Math.min(d.max, Math.max(d.min, v));
        if (c === state.controls[k]) continue;
        state.controls[k] = c;
        renderSlider(k);
        if (k === 'tws') renderPill();
      }
    },
    getControls() { return { ...state.controls, foil: state.foil, camera: state.camera }; },
    setTelemetry,
    setStage(st) {
      if (st && Number.isFinite(st.index)) {
        const count = Math.max(1, (st.count | 0) || state.stageCount);
        const s = { index: Math.max(0, st.index | 0), count, key: st.key, title: st.title || '', text: st.text || '' };
        if (count !== state.stageCount) {
          state.stageCount = count;
          state.stageTitles = Array.from({ length: count }, (_, i) => DEFAULT_STAGES[i] || '');
        }
        if (s.title) state.stageTitles[s.index] = s.title;
        const changed = !state.stage || state.stage.key !== s.key || state.stage.index !== s.index ||
          state.stage.count !== s.count || state.stage.title !== s.title || state.stage.text !== s.text;
        if (!changed) return;                      // safe to call every frame
        state.stage = s;
        renderPips();
        showStage(s);
      } else {
        if (!state.stage) return;
        state.stage = null;
        renderPips();
        showStage(null);
      }
    },
    toast,
    setDemoState(s) {
      if (!['idle', 'playing', 'done'].includes(s) || s === state.demo) return;
      state.demo = s;
      renderDemo();
    },
    setBoatClass(id) { if (BOAT_CLASSES[id] && id !== state.boat) { state.boat = id; renderBoat(); } },
    setFoil(id) {
      if (!FOIL_TYPES.includes(id) || id === state.foil) return;
      state.foil = id;
      renderFoil();
    },
    setTimeOfDay(t) { if ((t === 'day' || t === 'night') && t !== state.tod) { state.tod = t; renderConditions(); } },
    setScene(k, v) { const n = k === 'sky' ? selSky : k === 'water' ? selWater : k === 'lake' ? selLake : null; if (n && n.value !== v) n.value = v; },
    setAssist(m) { if (['full', 'sport', 'sim'].includes(m) && m !== state.assist) { state.assist = m; renderAssist(); } },
    setWind(m) { if (['steady', 'gusty', 'shifty'].includes(m) && m !== state.wind) { state.wind = m; renderAssist(); } },
    setSea(m) { if ((m === 'calm' || m === 'chop') && m !== state.sea) { state.sea = m; renderConditions(); } },
    setWater(m) { if ((m === 'firewatch' || m === 'classic') && m !== state.water) { state.water = m; renderWater(); } },
    setAutoRake(b) { b = !!b; if (b !== state.autoRake) { state.autoRake = b; renderAutoRake(); } },
    // visual style of the fantasy maps: 'default' | 'stylized'
    setStyle(v) { if ((v === 'default' || v === 'stylized') && v !== state.style) { state.style = v; renderStyle(); } },
    // quality: the chosen 'auto' | 'ultra' | 'high' | 'mobile' and the tier in use ('ultra' | 'high' | 'mobile')
    setQuality(choice, tier) {
      if (['auto', 'ultra', 'high', 'mobile'].includes(choice)) state.quality = choice;
      if (tier === 'ultra' || tier === 'high' || tier === 'mobile') state.qualityTier = tier;
      renderQuality();
    },
    // helm: 'auto' (shoreline loop) | 'manual'; status: short line under the toggle (Auto phase, or Manual power / keys)
    setHelm(mode, status) {
      let changed = false;
      if ((mode === 'auto' || mode === 'manual') && mode !== state.helm) { state.helm = mode; changed = true; }
      if (typeof status === 'string' && status !== state.helmStatus) { state.helmStatus = status; changed = true; }
      if (changed) renderHelm();
    },
    getHelm() { return state.helm; },
    setCamera(name) {
      if (!CAMERA_IDS.includes(name) || name === state.camera) return;
      state.camera = name;
      renderCamera();
    },
    // kind: 'demo' (default) or 'auto' (the shoreline autopilot) picks the banner text
    setDriven(b, kind) {
      b = !!b;
      const k = DRIVEN_TEXT[kind] ? kind : 'demo';
      if (b && k !== state.drivenKind) { state.drivenKind = k; el.drivenText.textContent = DRIVEN_TEXT[k]; renderPill(); }
      if (b === state.driven) return;
      state.driven = b;
      el.driven.hidden = !b;
      root.classList.toggle('is-driven', b);
      renderPill();
    },
    setLookValues(vals) {
      for (const [k, v] of Object.entries(vals)) {
        if (LOOK_SLIDERS[k] && Number.isFinite(v)) { state.look[k] = v; renderLookSlider(k); }
      }
    },
    setCollapsed(c) { setCollapsed(c); },
    hideVeil() {
      const v = doc.getElementById && doc.getElementById('veil');
      if (v) v.classList.add('is-hidden');
    },
    destroy() {
      clearTimeout(hudTimer); clearTimeout(toastTimer);
      for (const f of cleanups.splice(0)) f();
      root.innerHTML = '';
      root.classList.remove('fl-ui', 'is-collapsed', 'is-driven');
      if (root.__flUI === api) root.__flUI = null;
    },
  };
  root.__flUI = api;
  return api;
}
