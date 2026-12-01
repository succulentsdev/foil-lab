// quality.js — Auto | High | Mobile render tier.
//   'high'   = today's desktop path, unchanged (modules get quality 'high'; pixel ratio min(dpr, 2)).
//   'mobile' = the existing 'low' path (1024² boat shadow, no shoreline cascade, no planar water, no bloom,
//              lighter trees/landmarks) plus a pixel-ratio cap of 1.5.
// Auto picks 'mobile' for a coarse (touch) primary pointer, a viewport under 820 px or 4 cores or fewer.
// The choice is read from ?quality= / #quality= first, then localStorage, then Auto. Modules bake their tier in
// when they are built, so a change of tier is applied by a reload (see app.js onQuality).
export const QUALITY_KEY = 'foillab.quality';
export const QUALITY_CHOICES = ['auto', 'high', 'mobile'];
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

export function saveChoice(win, choice) {
  const c = norm(choice) || 'auto';
  try { if (win && win.localStorage) { if (c === 'auto') win.localStorage.removeItem(QUALITY_KEY); else win.localStorage.setItem(QUALITY_KEY, c); return true; } } catch (e) { /* fall through */ }
  return false;
}

// { choice, tier: 'high'|'mobile', quality: 'high'|'low' (what the modules take), maxPixelRatio, pixelRatio }
export function resolveQuality(win = globalThis, override) {
  const choice = norm(override) || readChoice(win);
  const tier = choice === 'auto' ? detectTier(win) : choice;
  const maxPixelRatio = tier === 'mobile' ? 1.5 : 2;
  return { choice, tier, quality: tier === 'mobile' ? 'low' : 'high', maxPixelRatio, pixelRatio: Math.min((win && win.devicePixelRatio) || 1, maxPixelRatio), auto: detectTier(win) };
}
