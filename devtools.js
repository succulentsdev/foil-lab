// devtools.js — look pass 01: dev-only perf meter (fps, frame ms, draw calls, triangles, GPU memory objects).
// Shown only with ?dev, ?perf or ?debug in the URL (LOOK.dev.perfMeter). Reads renderer.info, which app.js stops
// from auto-resetting so the numbers cover the whole frame (far + near pass, planar reflection, shadow maps, post).
export function createPerfMeter({ win, doc, renderer, LOOK, extra } = {}) {
  if (!doc || !doc.body || !renderer || !renderer.info) return null;
  const el = doc.createElement('div');
  el.className = 'fl-perf';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:40;pointer-events:none;'
    + 'font:11px/1.35 ui-monospace,"Geist Mono",monospace;color:#e9f1ff;background:rgba(3,6,13,.72);'
    + 'padding:6px 8px;border-radius:6px;white-space:pre;min-width:150px;';
  doc.body.appendChild(el);
  let acc = 0, frames = 0, worst = 0, shownAt = 0, fps = 0, ms = 0;
  const peak = { calls: 0, tris: 0 };
  const now = () => (win.performance || globalThis.performance || Date).now();
  return {
    el,
    // call once per frame after everything has rendered; d = frame time in s
    update(d) {
      if (!(d > 0)) return;
      acc += d; frames++; worst = Math.max(worst, d);
      const I = renderer.info;
      peak.calls = Math.max(peak.calls, I.render.calls); peak.tris = Math.max(peak.tris, I.render.triangles);
      const t = now();
      if (t - shownAt < 500) return;
      fps = frames / acc; ms = 1000 * acc / frames;
      const pr = typeof renderer.getPixelRatio === 'function' ? renderer.getPixelRatio() : 1;
      const x = typeof extra === 'function' ? extra() : '';
      el.textContent = `${fps.toFixed(0).padStart(3)} fps  ${ms.toFixed(1)} ms (worst ${(worst * 1000).toFixed(0)})\n`
        + `calls ${peak.calls}  tris ${(peak.tris / 1000).toFixed(0)}k\n`
        + `geo ${I.memory.geometries}  tex ${I.memory.textures}  prog ${I.programs ? I.programs.length : '?'}\n`
        + `px ratio ${pr.toFixed(2)}${x ? '\n' + x : ''}`;
      shownAt = t; acc = 0; frames = 0; worst = 0; peak.calls = 0; peak.tris = 0;
    },
    get fps() { return fps; }, get ms() { return ms; },
    dispose() { el.remove(); },
  };
}

// URL flags shared by the dev tools: ?dev (or ?debug) turns on the meter and the view keys; ?perf the meter alone
export function devFlags(win) {
  const s = (win && win.location && `${win.location.search || ''}&${(win.location.hash || '').replace(/^#/, '')}`) || '';
  const has = (k) => new RegExp(`(^|[?&])${k}(\\b|=)`).test(s);
  const m = /(?:^|[?&])view=([a-z0-9]+)/i.exec(s);
  return { dev: has('dev') || has('debug'), perf: has('perf'), view: m ? m[1].toLowerCase() : null };
}
