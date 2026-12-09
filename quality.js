// quality.js — Auto | Ultra | High | Mobile render tier.
//   'ultra'  = desktop / laptop only, never picked by Auto: the 'high' path for every lake module, plus the fantasy
//              maps' ultra pipeline (src/maps/fantasy/ultra.js: IBL, depth pre-pass contact foam, height mist,
//              HDR emissive bloom, hull froth) and 4× MSAA in the composer. Modules still get quality 'high';
//              the fantasy host and post.js get the `ultra` flag.
//   'high'   = the desktop path (modules get quality 'high'; pixel ratio min(dpr, 1.5)).
//   'mobile' = the existing 'low' path (1024² boat shadow, no shoreline cascade, no planar water, no bloom,
//              lighter trees/landmarks) plus a pixel-ratio cap of 1.5, starting at 1.25.
// Auto picks 'mobile' for a coarse (touch) primary pointer, a viewport under 820 px or 4 cores or fewer.
// The choice is read from ?quality= / #quality= first, then localStorage, then Auto. Modules bake their tier in
// when they are built, so a change of tier is applied by a reload (see app.js onQuality).
export const QUALITY_KEY = 'foillab.quality';
export const QUALITY_CHOICES = ['auto', 'ultra', 'high', 'mobile'];
const norm = (c) => { c = String(c || '').toLowerCase(); return c === 'low' ? 'mobile' : QUALITY_CHOICES.includes(c) ? c : null; };

export function detectTier(win = globalThis) {
  const w = win || {}, nav = w.navigator || {};
  let coarse = false;
  try { coarse = !!(typeof w.matchMedia === 'function' && w.matchMedia('(pointer: coarse)').matches); } catch (e) { coarse = false; }
  const small = (w.innerWidth || 1200) < 820 || (nav.hardwareConcurrency || 8) <= 4;
  return small || coarse ? 'mobile' : 'high';
}

export function readChoice(win = globalThis) {
  const w = win || {}, loc = w.location || {};
  const m = /[?&#]quality=([a-z]+)/i.exec(`${loc.search || ''}${loc.hash || ''}`);
  if (m && norm(m[1])) return norm(m[1]);
  try { const s = w.localStorage && w.localStorage.getItem(QUALITY_KEY); if (norm(s)) return norm(s); } catch (e) { /* storage blocked */ }
  return 'auto';
}

// visual style for the fantasy maps: 'default' | 'stylized' (Firewatch + Risk of Rain 2 look, src/maps/fantasy/stylized.js).
// ?style= / #style= first, then localStorage 'foillab.style'. Independent of the tier, but never on 'mobile'.
export function readStyle(win = globalThis) {
  const w = win || {}, loc = w.location || {};
  const m = /[?&#]style=([a-z]+)/i.exec(`${loc.search || ''}${loc.hash || ''}`);
  if (m) return m[1].toLowerCase() === 'stylized' ? 'stylized' : 'default';
  try { if (w.localStorage && w.localStorage.getItem('foillab.style') === 'stylized') return 'stylized'; } catch (e) { /* storage blocked */ }
  return 'default';
}

export function saveChoice(win, choice) {
  const c = norm(choice) || 'auto';
  try { if (win && win.localStorage) { if (c === 'auto') win.localStorage.removeItem(QUALITY_KEY); else win.localStorage.setItem(QUALITY_KEY, c); return true; } } catch (e) { /* fall through */ }
  return false;
}

// { choice, tier: 'ultra'|'high'|'mobile', quality: 'high'|'low' (what the modules take), ultra, maxPixelRatio, pixelRatio }
export function resolveQuality(win = globalThis, override) {
  const choice = norm(override) || readChoice(win);
  const tier = choice === 'auto' ? detectTier(win) : choice;
  // perf audit: desktop cap 2 → 1.5 (with MSAA in the composer, 2 cost ~15 M px × 4 samples on retina/1440p).
  // Mobile keeps 1.5 as the ceiling but starts at 1.25 (startPixelRatio); app.js's adaptive guard climbs back up
  // with headroom and may step down to floor (0.85 on mobile, 1 on desktop).
  const mobile = tier === 'mobile';
  // mobile budget: capped at 1.25 (iOS Safari at dpr 3 was the main fill-rate cost), starting at 1.1
  const maxPixelRatio = mobile ? 1.25 : 1.5, floor = mobile ? 0.85 : 1, startPixelRatio = mobile ? 1.1 : maxPixelRatio;
  const dpr = (win && win.devicePixelRatio) || 1;
  return { choice, tier, quality: mobile ? 'low' : 'high', ultra: tier === 'ultra', style: mobile ? 'default' : readStyle(win), maxPixelRatio, startPixelRatio, floor,
    pixelRatio: Math.min(dpr, startPixelRatio), auto: detectTier(win) };
}
