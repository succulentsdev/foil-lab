// look.js — every look-dev tunable in one place (look passes 01–10, Nov 30 2026).
// Rule for all of it: stylized shapes, physically believable light (Firewatch palette and haze,
// Sea of Thieves water). Colours are sRGB hex unless a comment says linear. Modules read these when
// they are built or every frame (as noted); edit here, reload.
const _WOPT_QS = (() => { try { const l = globalThis.location; return l ? `${l.search || ''}${l.hash || ''}` : ''; } catch (e) { return ''; } })();
export const WATER_OPT = (() => { const m = /[?&#]waterOpt=([012])\b/.exec(_WOPT_QS); return m ? Number(m[1]) : 2; })();
export const FW_OPT = (() => { const m = /[?&#]fw=([0123])\b/.exec(_WOPT_QS); return m ? Number(m[1]) : 0; })();
export const GODRAYS_OPT = (() => { const m = /[?&#]godrays=(0|off|false|debug)\b/i.exec(_WOPT_QS); return m ? m[1].toLowerCase() : 'on'; })();   // Environment FX: volumetric godrays (godrays.js)

export const LOOK = {
  waterOpt: WATER_OPT,
  fwOpt: FW_OPT,
  godraysOpt: GODRAYS_OPT,
  firewatch: null,
  // ---- pass 01: dev tools -------------------------------------------------------------------
  dev: {
    perfMeter: true,          // fps / draw calls / triangles readout, only with ?dev or ?debug in the URL
    viewKeys: true,           // keys 1–4 jump to screenshot views A–D, only with ?dev or ?debug
  },
  // Screenshot views (pass 01). ?view=a|b|c|d (or keys 1–4 with ?dev) put the sim in a fixed state, park the
  // camera at a fixed pose relative to the boat and freeze time, so before/after shots match frame for frame.
  views: {
    a: { tod: 'day', camera: 'follow', state: 'displacement', cam: { back: 26, side: 9, up: 11, lookAhead: 6, lookUp: 1.0, fov: 50 } },
    b: { tod: 'day', camera: 'orbit', state: 'liftoff', cam: { back: -3.2, side: 3.4, up: 0.9, lookAhead: 0.2, lookUp: 4.2, fov: 58 } },
    c: { tod: 'day', camera: 'bow', state: 'liftoff', cam: null },        // the Foil camera's own pose, frozen
    d: { tod: 'night', camera: 'follow', state: 'displacement', cam: { back: 26, side: 9, up: 11, lookAhead: 6, lookUp: 1.0, fov: 50 } },
    d2: { tod: 'night', camera: 'orbit', state: 'liftoff', cam: { back: -3.2, side: 3.4, up: 0.9, lookAhead: 0.2, lookUp: 4.2, fov: 58 } },
    // sim states: seconds of the takeoff demo script to run before freezing (deterministic)
    states: { displacement: 4, liftoff: 19 },
  },

  // ---- pass 02: light foundation --------------------------------------------------------------
  toneMapping: 'agx',   /* look 30: AgX by day for the midday sky */   /* look 23: ACES again by day for the restored sunset sky (look 18–22: 'agx') */
  toneMappingNight: 'aces',        // 'aces' | 'agx'. ACES kept: the sunset sky stops are inverted through ACES (atmosphere.js) and
                              // AgX desaturated those oranges toward yellow in a numeric check (see LOOK02.md)
  exposureDay: 1.0,   /* look 40: brighter midday (look 34: 0.95) */   /* look 34 (look 33: 1.12) */   /* look 33: crisp midday (look 30–32: 1.05) */   /* look 30 (look 22–29: 1.0) */   /* look 22: was 1.05 (look 18: was 1.01) */          // renderer.toneMappingExposure by day (atmosphere.js rig.exposure is set from this)
  exposureNight: 1.0,         // ... and at night
  envMapIntensity: {          // how much of the sky (PMREM) each kind of material picks up
    hull: 0.85, sail: 0.55, tramp: 0.35, metal: 1.0, foil: 1.0, crew: 0.45, world: 1.0,
  },
  hemi: {
    day: { sky: 0x4da6ff, ground: 0xc4a878, intensity: 0.30 },   /* look 34: 0.30 (look 33: 0.45) */   /* look 33: blue sky over warm sand bounce (was 0x8d93b8 / 0x2b383d / 0.24) */   /* look 22: shadow fill ground #2b383d (was 0x10262f) */   // look 15: sky fill 40 % toward pale blue (was lilac 0x8d7fae)   // zenith lilac, dark lake teal; fill only
    night: { sky: 0x1b2a4a, ground: 0x04070c, intensity: 0.32 },
  },
  shadow: {
    mapHigh: 2048, mapLow: 1024,   // boat map (was 4096 on high): ≈5 mm texels over the ±5.2 m box, 10 mm on mobile
    biasM: 0.008,                  // m: depth bias in world metres (shadows.js converts it to three's normalised bias)
    normalBias: 0.03,   /* look 33 (was 0.02) */           // m: receivers pushed along their normal (no acne on hull and sail)
    // look 33: the world (shoreline) cascade: ±180 m ortho box, 4096² on high where the GPU allows, three's normalised bias
    world: { half: 180, mapSize: 4096, bias: -0.0004, normalBias: 0.03 },
    minCasterSize: 0.15,           // m: parts with a smaller bounding radius (blocks, rings, crew hands/cap) cast none
    minRodRadius: 0.006,           // m: stays, shrouds and sheets thinner than this cast none (were on since pass 4)
  },
  materials: {
    white: 0xf2ede6,               // nothing pure white: hull gelcoat, jib furl, rope
    black: 0x151515,               // nothing pure black: shades, darkest fittings
    hullRoughness: 0.35, hullClearcoat: 0.5, hullClearcoatRoughness: 0.12,   // was 0.42 / 1.0 / 0.05 (mirror-hard)
    sailRoughness: 0.8,            // was 0.62; the weave still adds a little on top
    trampRoughness: 0.9,
    crewRoughness: 0.8,
  },

  // ---- pass 03: water surface -----------------------------------------------------------------
  water: {
    normalNear: 30,            // m: full ripple strength inside this distance
    normalFar: 300,            // m: ripples fade to normalFloor by here (calm, glassy far lake)
    normalFloor: 0.06,         // share of ripple slope left in the far lake
    fineNear: 18,              // m: the finest ripple layer exists only inside this distance
    microScale: 0.55,          // short wind-wave slope (was 1.0): fewer, calmer facets
    bigWaveScale: 1.25,        // the two broad layers (~4 m and ~1.5 m) carry the shape instead
    f0: 0.02, fresnelMax: 0.62, fresnelSoft: { f0: 0.02, k: 0.6, pow: 4.5 },   /* look 30: 0.02 + 0.48(1 − N·V)^5, 0.02–0.50 (look 29: 0.015/0.42/5.5) */   /* look 29: sky Fresnel 0.015 + 0.42(1 − N·V)^5.5, 0.015–0.42 (look 28: 0.02/0.80/4, cap 0.78) */   /* look 28: softened Fresnel (look 27: 0.98 / 5 / 0.85) */ grazingSmooth: 0, crestGlow: { color: [0.0091, 0.4793, 0.3916], strength: 0 }, crestSSS: { color: 0x18e0cc, intensity: 0.6 },   /* look 35: #18e0cc (Grant; look 30: #22f0d8) */ sunSpec: { sheen: 0.40 },    /* look 27: crest SSS #19e0c8 replaces the #18b8a8 glow; dual-lobe sun spec */ grazingSlate: { color: 0x7ba1b8, mix: 0 },   /* look 27: Schlick clamped 0.85; v37's 60 % grazing normal blend and #7ba1b8 lean off; crest SSS #18b8a8 (linear), subtle */
    microSines: 0, legacyNoise: 0, normalOctaves: { base: WATER_OPT === 2 ? 11.0 : 15.0, normalScale: 0.24, scaleRange: WATER_OPT === 2 ? [0.11, 0.22] : [0.08, 0.14], finest: WATER_OPT === 2 ? 0.24 : 0.15,   /* look 43: 4th octave on */   /* look 30: 3 octaves, 0.08–0.14 */ farShare: 0.35, fade: [40, 600] },   /* look 28: wavelengths ×2.5 (base 6.1 → 15 m); scale capped 0.06–0.16 with wind inside it */   /* look 27: sine facets and single-direction noise layers off; 4 rotated octaves 0 / 0.65 / 1.38 / 2.21 rad × 1 / 2.13 / 4.37 / 8.91 */   /* look 26: crest SSS glow; cool slate-blue grazing reflections far out */   /* look 26: Grant's F0 0.02 (exp 5); grazing ripples ease 60 % toward the wave normal for Fresnel and the mirror ray (no sky/body bands) */   /* look 25 was 0.045: the stylized-pass mirror back (look 12–24: 0.015–0.02) */   /* look 17: was 0.02 */                  // Schlick F0 (look 12: physical 0.02, was 0.045: deep water reads sapphire, not grey-pink)
    fresnelPow: 5.0,   /* look 17: was 4.5 */           // look 12: Schlick exponent (was 5)
    skyTint: 0.2,              // body colour tinted toward the sky near the horizon (look 12: was 0.35, washed the deep water pink-grey)
    shallow: 0x2d9a8a,         // shoreline band
    deep: 0x0b3a40,            // open-lake teal
    shoreBand: 0.35,           // extra lift of the shallow colour in the first ~25 m off any shore
    glitterNear: 20, glitterFar: 160,   // m: crisp sparkles near the boat fade out over this range
    glowVar: 0.02,             // slope variance the calmed ripples hand to the sun path, so far out it is a soft band
  },

  // ---- pass 04: reflections and shadows on the water ----------------------------------------------
  reflection: {
    blurNear: 0.6,             // mip level of the half-res planar mirror near the camera (0 = sharp)
    blurFar: 3.2,              // mip level far out (soft): forest and Resort reflections never mirror-sharp
    blurDist: 900,             // m over which the blur (and the distortion) grows
    distortionScale: 0.35, planarMix: 0.85, shadowLift: 0.03, desat: 0, skyDesat: 0.06 /* look 40: was 0.25, the grey cast on grazing reflections */,   /* look 29: 25 % on the whole sky + planar reflection (look 28: 10 % planar only) */   // look 28: bend −65 %, planar × 0.85 over the sky IBL, light desat + shadow lift
    distortion: 0.11,          // wave-normal bend of the mirror lookup (the brief's LOOK.reflectionDistortion)
    distortionShore: 2.0,      // ... grows ×this by blurDist, so far shore reflections still wobble on the calm far lake
    streak: 0.012,             // uv: vertical smear of the blur taps (reflections stretch toward the viewer)
    fadeStart: 900, fadeEnd: 5000,   // m: the mirror fades into the sky reflection (no cut-off line)
    near: 0.5, far: 60000,     // reflection camera planes (far was 6000: with the oblique clip this cut a line across the lake)
    farLayer: false,           // perf audit: off (was true): the far terrain + ~124k trees made the mirror a full extra scene render; the firewatch water barely shows them. Was: also mirror the far-pass-only terrain and trees (they ended in a jagged edge)
    shadowSpecCut: 0.85,   /* look 25: hull and foil shadows cut the sun path (was 0.35) */       // the boat's shadow only takes this share of the glitter/specular
    shadowBody: 0.22,   /* look 25: soft visible shadow on the water (was 0.05) */          // ... and darkens the water body by this share (was ~45 %: the long hard shadow)
    contactDark: 0.38,         // soft dark patch right under the hulls and where struts enter the water
  },


  // ---- pass 05: underwater --------------------------------------------------------------------
  underwater: {
    absorption: [2.3, 1.45, 1.2],   // 1/m per channel (red goes first): a foil is clear at 10–20 cm, mostly gone by ~1.5 m
    scatter: 1.7,                   // 1/m: fade toward the deep water colour, fade = 1 − exp(−depth · scatter)
    absorptionFromBelow: [0.32, 0.17, 0.13], scatterFromBelow: 0.18,   // camera under the surface: the old, gentle values
    refraction: 0.03,               // wave-normal wobble of what lies below (the brief's LOOK.refraction; was 0.035)
    shadowDepth: WATER_OPT >= 1 ? 5.5 : 0.04,              // m below the surface where receiving shadows stops (no foil shadows on the lake bed)
  },


  // ---- pass 06: foam, wake, spray ---------------------------------------------------------------
  foam: {
    shoreLace: WATER_OPT === 2 ? { strength: 1.45, depth: 0.95, wetSand: 0x7d6b4e } : { strength: 1.2, depth: 0.65, wetSand: 0x8f7a58 },   // look 44: wider, whiter band (was 0.9 / 0.4)   // look 26: lacy cellular shore foam where < 0.4 m deep, over wet tan sand
    crestCaps: { strength: 0, steepness: 0.35 },   // look 27: replaced by crestFoam
    crestFoam: { strength: 0, brightness: 0.8 },   // look 36: the Worley crest-foam web is removed (brightness still tints the streaks)
    windStreaks: { strength: 0.22 },   // look 36: soft fBM wind-streak mist, only above 13 kt
    swash: { strength: WATER_OPT === 2 ? 1.15 : 0.9 },   // look 30: animated shoreline swash bands under 1.2 m   // look 27: webbed crest foam (wind threshold), tinted sky-blue → warm   // look 26: foam breakup on the sharpest chop crests
    albedo: 0xe6edf0,          // look 12: cool white (was 0xe9e0d0, warm)
    lace: { scale: WATER_OPT === 2 ? 3.6 : 3.1, fine: WATER_OPT === 2 ? 8.5 : 7.3, freshWidth: WATER_OPT === 2 ? 0.42 : 0.75, oldWidth: WATER_OPT === 2 ? 0.10 : 0.12,   /* look 40: finer, lacier (was 1.0 / 0.16) */   // look 12: cellular foam web (per m; edge width fresh -> old) (13: 0.8/0.07 -> 1.0/0.16, softer)
      warp: 1.15, warpFreq: 2.5,   /* look 40: 1.15 (was 0.9) */       // look 13: 2-octave scrolling noise warp of the lace (cell units; per m): no straight polygon edges
      turb: [9.0, 3.2] },   /* look 40: more turbulent break-up (was 7.0 / 2.6) */             // look 13: break-up noise frequency across / along the travel (per m): frothy clusters and streaks
    sunTint: 0.65,   /* look 25: foam takes ~65 % of the golden sun (was 0.35) */             // look 12: share of the sunset light colour the foam takes (was all of it: peach)
                               // (foam is lit by the sun and sky, never emissive)
    soft: 0.09,                // smoothstep half-width of the blob edge (rounded, soft shapes)
    scale: 1.0,                // ×the noise frequency of the blobs
    ageBreak: 0.55,            // how far the threshold rises as foam ages: dense → islands → gone
    maxBright: 0.88,   /* look 40: sunlit pop (was 0.82); glints still bloom alone above 1.2 */           // foam never brighter than this (display-linear), so glints stay the brightest thing
    kelvin: 0.354,             // tan(19.5°): each foam line spreads into a V at the Kelvin half-angle
    hullWMax: 5.5, strutWMax: 3.0,   // m: widest half width of a hull / strut wake
    flyingScale: 0.45,         // flying: strut lines only, at this share of their displacement strength
  },
  spray: {
    rate: 0.42,   /* look 40: subtle foil-piercing spray (was 0.3) */                 // share of the old emission rate (tens of drops, not thousands)
    life: [0.45, 0.95],        // s (look 40)
    size: [0.01, 0.06],        // m (look 40: finer drops)
    streak: 0.0,               // s of motion blur on a drop (was 0.03: the streaks); 0 = round droplets
  },

  // ---- pass 07: boat shading ----------------------------------------------------------------------
  boat: {
    sailBacklight: 1.35,       // glow of sun through the cloth
    sailBacklightPower: 2.5,   // tightness of the glow around the sun direction
    rimColor: 0xffb070,        // sunset rim (night uses LOOK.night.rimColor)
    rimStrength: 0.55,
    rimPower: 3.0,
    waterlineBand: 0.09,       // m: wetter, darker band above the waterline
    waterlineDark: 0.78,
    riggingFadeNear: 8, riggingFadeFar: 60,   // m: thin lines fade with distance instead of aliasing
    riggingMinOpacity: 0.25,
  },

  // ---- pass 08: forest, shore, atmosphere ---------------------------------------------------------
  // look 16: crisp wave-normal lighting and a textured lakebed
  waterChop: {
    detailGain: 2.6,           // the 6.1 m / 1.6 m day ripple layers' slope x
    facet: WATER_OPT === 2 ? 0.35 : 0, troughAO: WATER_OPT === 2 ? 0.55 : 0.35,   /* look 28: per-facet N·L sun shading off (was 0.9) */   /* look 17: back slopes darker by up to this share */                // per-facet sun shading: sun-facing slopes brighten, back slopes drop to teal-blue
    facetShadow: WATER_OPT === 2 ? 0x041e33 : 0x072c3d,   /* look 26: deep dark teal-blue troughs */   /* look 25: troughs to rich teal-navy (was 0x0f4a5e) */ troughOnBody: WATER_OPT === 2 ? 0.78 : 0.6,   // look 25: share of it kept over the physical body (was 0)     // back-slope tint target
    reflNear: 1.0,   /* look 28: no near reflectance cut (was 0.62), Fresnel alone decides */   /* look 25: look 16's strong near reflections back (look 20–24: 0.38) */   /* look 20: less overcast-sky lift on the body (was 0.5); look 17: was 0.62 (bright reflections at grazing angles only) */            // near sky-reflection cap (was DAY_REFL.near 0.45)
  },
  // look 17: macro wind lanes: slow world-space mask (30–80 m) over ripple strength and roughness
  windLanes: { along: 80, across: 30, glassy: 0.4, ruffled: 1.3, drift: 0.012, darken: 0.1 },
  lakebed: {
    rippleDepth: 1.5, rippleLambda: 0.38, ripple: 0.35,   // pale sand ripples (m, m, contrast)
    weedFrom: 0.5, weedTo: 3.0, elong: 3.2,   /* look 19: 0.5–4 m (look 18: 0.6–3.2 m) */ weed: 1.0,   /* look 19: high contrast (was 0.85) */ fadeOut: 5.0, pebbles: 0.35,   // look 17: all bed noise gone by 5 m; fine pebbles in 0–2.5 m
                  // rocks / weed beds (depth band m, cover)
    weedCol: 0x34341c,   /* look 19: dark olive-brown (look 18: 0x2e3a1e) */ rockCol: 0x5a5444,                 // olive-brown weed, grey-brown rock (bed albedo)
    weedWater: 0x123d3b,                                  // the water colour over a weed bed
    patchCol: 0x2f4734, patchScale: 14, patchBlend: [0.35, 0.75],   /* look 22: muted dark forest-olive (look 20: 0x3a422b) */   // soft fBM bed patches, never black
    patchElong: 3.5, patchWarp: 7.0, patchEdge: 0.22,   // look 21: weed beds stretched along the shore (x), domain warp (m), rocky edge breakup
    sinkFloor: true,   // look 26: DEM shoreline quads slide under the bed mesh (no −2.1 m floor cutting through it)
    rocks: { on: true, clusters: 150, perCluster: [3, 7], spread: 4.5, size: [0.45, 1.6], minDepth: 0.5, maxDepth: 5.0, clearance: 0.35, color: 0x5d564b, colorAlt: 0x3f4038 },   // look 26: low-poly rock clusters, 0.5–5 m
    weedBeds: { on: true, beds: 110, perBed: [10, 22], spread: 5.0, height: [0.35, 1.1], clearance: 0.3, color: 0x243829 },   // look 26: dark olive weed beds (#243829)
    grainFade: [12, 40], bedMinDepth: 0.15,   // look 20: pebble/sand grain fades out 12→40 m away; bed mesh ≥ 0.15 m under the water plane
    // look 32: the lakebed's own procedural floor (terrain.js FS_GROUND, under water): depth gradient, weed-bed floor
    // painted from the shared weedMask, current ripples (colour ±8 % and normal). waterPaint: false switches off the
    // water shader's older painted bed (look 16–26 ripples / weed patches) so the two don't overlay; prepassFloor is
    // the minimum bed brightness the water shader allows (× sunlit sand; was 0.45, which lifted dark weed to sand)
    // look 33: continuous exp depth ramps: shore sand → warm golden shallows (0–3.5 m) → submerged sand past 3 m → silt
    // past 4.5 m; weed beds feathered (smoothstep 0.32–0.75 × dapple) and mottled olive-brown / mossy amber / sand
    floor: { on: true, shore: WATER_OPT === 2 ? 0x9c8c6c : 0x6e624c, shallow: WATER_OPT === 2 ? 0x9c8c6c : 0x6e624c,   /* look 45: wet North Idaho granite/silt (was look 38: 0xa89268 warm tan) */ deepSand: WATER_OPT === 2 ? 0x5c5c46 : 0x4a4c3b, silt: 0x223023, gravel: 0x5e6345, grainMix: 0.12,   /* look 36: open sand #9c8862 → gravel #5e6345 → weed #283823, sand kept across the 4.2 m shelf, silt past ~4.5 m (look 35: 8f7b56 / 5d5a3f from 2 m, silt from 2.5 m) */   /* look 35: wet golden-ochre → dark olive silt below ~5 m (look 34: c8b48a / b59f7a / 5a5040) */   /* look 34: dry warm tan, warm-brown silt, no cyan (was d6c29f / d9c193 / 2d3b38) */ shoreK: 3.0, deepSandFrom: 3.0, deepSandK: 0.45, siltFrom: 4.5, siltK: 0.5, grain: 0.12,
             weed: 0x2d3e28, weedLight: 0x384328,   /* look 42: soft olive-brown weed-bed base #2d3e28, no amber (look 38: 283823 / 3b421c) */   /* look 36: core weed #283823 (look 34: 1b2b18) */   /* look 34: deep olive-brown + amber-moss (was 2b3821 / 4d5428) */ weedPaint: 0.35,   /* look 43: share of the painted weed floor kept (1 = look 42's dark beds; the 3D plants carry the green now) */ weedSand: WATER_OPT === 2 ? 0x9c8c6c : 0x6e624c,   /* look 45 (look 38: a89268) */ weedDepth: [0.4, 4.8], weedFadeK: 0.6,
             ripple: { contrast: 0.05, height: 0.02,   /* look 38: lower contrast (was 0.08 / 0.03 m) */ kx: 3.5, kz: 2.0, warpFreq: 0.4, warp: 5.0, fadeFrom: 4.0, fadeK: 0.7 },
             waterPaint: false, prepassFloor: 0.05 },
    weedMask: { angle: 0.4, length: 90, width: 10, warp: 8, warpScale: 25,   /* look 36: q = p + fbm(p·0.04)·8 (was 9 / 40) */ bandFreq: 1.3, band: 0.45, mid: 0.56, contrast: 1.8, detailScale: 2.8, edge: [0.18, 0.88], soften: true, dappleMin: 0.72,   /* look 36: smoothstep(0.18, 0.88) then smoothstep again, gentle dapple (was [0.32, 0.75], 0.4 + 0.6 dapple) */ },   // look 33: longer shore-parallel bands, feathered dappled edges   // look 32: weedMask.js (shared by the floor and the kelp)
    paleSand: WATER_OPT === 2 ? 0x9c8c6c : 0x6e624c,   /* look 45 (look 38: a89268, look 36: 9c8862, look 35: 8f7b56) */   /* look 22: wet / submerged sand (look 19: 0xcfc2a8) */
    // look 19: a real sloping lake-bed mesh (terrain.js buildLakebed): 0 → shelfDepth over shelfWidth m from shore with a
    // sandbar, then a steady slope to `channel` m at channelAt m; drawn out to bandMax m (beyond: the same profile, estimated)
    bathy: { on: true, reach: 260, powReach: 0, powExp: 1.85, landK: 2.5, lowNoise: 0.4, lowNoiseScale: 90, beach: { at: 25, depth: 2.0 }, shelf: { at: 120, depth: 4.6 },   /* look 47b: channelAt 260→300 (ramp over 180m not 140m), distDarken=0, deepRate 0.085→0.065 — smooth gradient not stark band */   /* look 46: 3-zone shelf — beach 0–25m to −2.0m, corridor 25–120m to −4.6m (12–15ft), deep 120–260m to −22m */   /* look 37: ONE curve, channel·(d/180)^1.85 soft-landed on the channel (C∞ soft-min, no kink at 180 m), ±0.4 m low-frequency relief; powReach 0 restores look 36's shelf + Hermite */ shelfTo: 4.6, shelfAt: 0, deepReach: 140,   /* look 36: clear shelf 0 → −4.2 m at 85 m, then a smooth Hermite to −22 m by 205 m (look 35: eased over 165 m) */ shelfDepth: 2.5, shelfWidth: 40, channel: 22, channelAt: 300,   /* look 35: eased 0 → −22 m over 165 m (was exp 0 → −16 m) */   /* look 34: one smooth slope 0 → −16 m (was 12) */ bar: 0, barAt: 24, barWidth: 7, undulate: 0.08,   /* look 34: no sandbar bump, gentler undulation (was 0.35 / 0.15) */ bandMax: 520, spacingHigh: 12, farSize: 16384, farSpacing: 64, /* lakebed (merged from the live site): the far bed mesh spans this square at this spacing, so the floor is continuous under the whole visible lake */ smooth: true }   /* look 23: smooth exponential profile, no shelf edge */   /* look 21: bed mesh spans the whole bay, no ~300 m drop-off (was bandMax 300, spacing 8) */,                                   // sunlit shallow sand tint
  },
  // look 31: underwater life (underwaterLife.js, high tier): replaces lakebed.rocks / weedBeds
  underwaterLife: {
    on: true,
    region: [60, -900, 1250, -120],   // world x0, z0, x1, z1: NIC Beach → City Park → Resort shallows
    topClear: 0.25,                   // m: nothing reaches above y = −0.25
    // look 33: ~2.2x fuller tufts in dense overlapping clusters (most in 0.5–3.5 m and along bed / rock edges), four
    // palettes, each a root → tip gradient (base in an instanced attribute, tip in the instance colour)
    // look 36 (Grant): the whole 15–85 m shelf (bed 0.4–4.5 m deep). Kelp: 1,800 arched 5–7 blade tufts 0.8–2.2 m tall in
    // the weed beds (look 34: 4,400 six-blade tufts 1.2–3 m in 0.4–3.5 m), emerald / olive-lime / golden-amber / bronze
    kelp: { rockShare: 0.85, count: 2400,   /* look 44: weed round most boulders (was 900) */   /* look 43: sparse pondweed clusters (was 1600) */   /* look 40 (Grant: lush swaying multi-blade kelp along the flight path, back after look 39 removed it; look 36: 1800) */ blades: 6, bladeRange: [5, 7], bladeWidth: [0.18, 0.26], scale: 2.0, height: [0.9, 2.2], depth: [0.4, 4.2], cover: 0.4,
            perCluster: [5, 10], clusterRadius: 1.4, shallow: [0.4, 4.5], deepShare: 0.0, edgeShare: 0.1,
            types: [ { w: 0.28, base: 0x14301a, tip: 0x244d2a }, { w: 0.30, base: 0x1c4222, tip: 0x346e38 }, { w: 0.24, base: 0x2c4a20, tip: 0x4d7a36 }, { w: 0.18, base: 0x3a5524, tip: 0x6b8f3a } ], roughness: 0.8 }   /* look 42 (Grant): freshwater greens only, forest-kelp #244d2a, emerald #346e38, olive #4d7a36, sunlit moss #6b8f3a (look 40: olive / amber / russet / lime) */   /* look 40: olive-green, golden-amber, russet-copper, olive-lime (look 36: emerald / olive-lime / amber / bronze) */,
    // look 36: low leafy star / crossed-frond clusters, 0.6–1.1 m across, 0.35–0.75 m tall, on the rock bases and the bed edges
    bush: { count: 1500,   /* look 44 (was 600) */   /* look 43: sparser (was 1000) */ kelpShare: 0.55,   /* look 40: back (look 39: 0, look 36: 900) */ fronds: 9, width: [0.7, 1.2], height: [0.35, 0.75], depth: [0.4, 4.2], rockShare: 0.25, transition: [0.12, 0.6],
            perCluster: [2, 5], clusterRadius: 1.0, rootDark: 0.45, roughness: 0.8, palette: [0x2f6a34, 0x3f7d3a, 0x56853a, 0x6b8f3a] }   /* look 42: eelgrass greens, tight around the kelp bases and stones (look 40: red / orange / lime / teal) */,
    // look 36: stylised coral / freshwater sponge, 4–6 tapered or flared branches, 0.35–0.85 m, only around rocks 0.5–3.8 m deep
    coral: { count: 0,   /* look 42 (Grant): no coral patchwork */   /* look 40 (Grant): stylised reef / sponge accents tucked round the boulders for the clear-water reef pop (look 39: 0) */ branches: [4, 6], scale: [0.35, 0.85], depth: [0.5, 3.8], perRock: [2, 4], roughness: 0.8,
             palette: [0xe08a6c, 0xd4a03c, 0xb06a7c, 0x7a5c8c] },   /* look 40: warm coral-peach, golden-ochre, muted rose, violet (look 36: d96b52 dba53b 7d4e7a 3eb09c) */
    channels: { width: 7, spacing: 26, angle: 1.2, warp: 9, warpScale: 40 },   // look 40: winding open sand lanes (m wide, every m, direction rad, ±warp m on warpScale m cells) kept free of kelp, bush and rock clusters
    // look 33/36: granite / river-stone clusters over the whole shelf (look 33: 80 clusters, 0.4–2.5 m)
    rocks: { clusters: 420, perCluster: [3, 5], spread: 3.5, boulder: [1.0, 2.6], cobble: [0.35, 1.0],   /* look 44: dense mossy boulders every few m (was 90, 2.2–5.5 m) */ scaleY: [0.45, 0.65], sink: 0.45,   /* look 40: more, larger, half-buried granite (look 36: 150 clusters, 0.5–1.2 m, sink 0.35) */ depth: [0.4, 5.5],   /* look 43: into the mid depths (was 4.2) */
             edge: [0.15, 0.5], edgeShare: 0.6, palette: WATER_OPT === 2 ? [0x6e7878, 0x576366, 0x7d837d, 0x4b575b, 0x6b6a5e, 0x5c5b50] : [0x8d877b, 0x77736a, 0x9a9384, 0x6a665e, 0x7d6c58, 0x6e5f4e, 0x6f7a58, 0x5d6b47],
             caustic: { strength: WATER_OPT === 2 ? 1.65 : 1.1, shallowDepth: 6, attenuation: WATER_OPT === 2 ? 0.26 : 0.28, maxDepth: 14, scale: 0.68, speed: 0.5, width: WATER_OPT === 2 ? 0.14 : 0.22 },   // look 43: rock caustics (bed values)
      moss: { colors: WATER_OPT === 2 ? [0x688232, 0x465e22] : [0x5b6e2f, 0x3f5426], cover: WATER_OPT === 2 ? 0.82 : 0.75, ramp: WATER_OPT === 2 ? [0.30, 0.78] : [0.35, 0.85] } },   /* look 43: moss on up-facing faces: tops olive-moss #5b6e2f / #3f5426, flanks stay grey-brown; cover 0 = off */   /* look 43: muted greys, river-stone browns #7d6c58 #6e5f4e, mossy greens #6f7a58 #5d6b47 */   /* look 40: speckled granite greys and warm tans */
    fish: { schools: 8, perSchool: 30, depth: [0.6, 4.2], radius: [6, 14], speed: 0.7,   /* look 36: 8 schools over the shelf (was 5, 1–4.5 m) */
            anchors: [[286, -290, 60], [400, -300, 70], [500, -290, 80], [620, -290, 70], [725, -285, 60], [850, -260, 70], [960, -230, 60], [1100, -200, 70]],   // [x, z, ±m] near NIC Beach / City Park / Resort
            palette: [0x9ecae1, 0xd4a843, 0xe07a38], weights: [0.55, 0.35, 0.10] },
  },
  // look 15: calmer daytime tint (real NIC photos)
  // ---- look 18: daylight HDR (bright PNW afternoon; AgX by day) ------------------------------------
  daylight: {
    sunsetSky: false,   // look 30: midday PNW sky (look 23–29: the sunset sky)
    sunsetSun: { elevation: 12, color: 0xffcf8c },   // look 25: golden-hour sun for the sunset sky (look 15–17: 14°, #ffa458 → 40 % toward #fff3df)   // look 23: use the look 15–17 calm sunset sky (14° amber sun, peach/blue stops, warm haze) until a skybox lands; false = the PNW afternoon below
    elevation: 52, sun: 0xfff8eb, sunIntensity: 3.8,   /* look 34 (look 33: 0xfff7e8, 4.2) */   /* look 33: crisp high-contrast midday (look 30–32: 0xfff8eb, 3.0) */   /* look 30 (was 40°, 0xfff6e5, 3.6) */   /* look 22 (look 18: 0xfff7e8, 3.8) */         // crisp warm-white sun, ~40° up (was 14°, amber, 4.25)
    sky: WATER_OPT === 2 ? { zenith: 0x0c4ec2, mid: 0x2d84e0, horizon: 0x8cc9f5, horizonSun: 0xc2e6ff } : { zenith: 0x1561c9, mid: 0x4e98e3, horizon: 0x9fd0f6, horizonSun: 0xc6e6ff },   /* look 40 (Grant: bright crisp midday azure, no grey horizon; the PMREM bakes from this same sky, so grazing water reflections go cobalt): look 34 was 1868c4 67a6e6 b5dfff d6efff */   /* look 34: clear summer blue (look 30–33: 3d82c4 8dbde6 d8ecfa e8f4fc) */   /* look 30: clean midday blue (was 9ab9d4 bbcfe0 dce5ec e6ebef) */   /* look 22 (look 18: 6da4d8 a8c7e4 dce8f2 e9eef0) */   // displayed sRGB stops
    rayleigh: 2.2, mieG: 0.82, hdrIntensity: 0.85,   /* look 33: deep clean blue (was 0.38); an HDRI, if dropped in, ×0.85 */
    cirrus: { amount: 0.55, height: 7000, scale: 2600, stretch: 6.0, angle: 0.6, cover: 0.52, soft: 0.16, drift: 1.6 },   // look 33: wispy fBM cirrus layer (white, alpha-blended)
    turbidity: 2.0, mie: 0.003, clouds: 0.18,   /* look 33: mie 0.003 (was 0.0035) */               // clearer air, fewer wispy white clouds (was 2.6 / 0.0055 / 0.3)
    haze: WATER_OPT === 2 ? 0x98c9f2 : 0xa8d2f4, hazeMix: 1.0,   /* look 40: bluer, so far ridges step back into blue layers, not a pale veil (look 34: 0xc4e4ff) */   /* look 34 (look 33: 0xcce8ff) */   /* look 33: pale sky-blue FogExp2 (look 22–32: 0x7e9bb3) */   /* look 22: cool blue-grey mountain haze (was 0xa6bfd4) */                           // cool-blue aerial haze (FogExp2 colour)
    hdr: 'env/daylight.hdr',                                 // drop a 2K daylight HDRI here: sky + environment, intensity 1
  },
  dayCalm: {
    amount: 0.4,               // share of the sunset orange taken out of the sun, sky stops and skyline haze
    sun: 0xfff3df,             // warm-white target for the sun
    shoreFoam: WATER_OPT === 2 ? 0.85 : 0.6,            // beach swash foam x (look 44: surf ribbon back, was 0.1)
    wetBand: 1.4,              // m: dark wet-sand band at the waterline
  },
  // look 14: NIC beach (aerial photos)
  nicBeach: {
    sand: 0xcbb796,   /* look 22: warm golden-tan (look 18: 0xcfc2a8) */ gravel: 0x917b5c,   /* look 21: darker pebble/gravel noise */            // pale dry sand (was #d3c09a / #d6c49e)
    widen: 1.35,               // sand strip width x
    lawnPad: 0x6d8c32,   /* look 22: sunlit yellow-green turf (look 18: 0x5a8a3a) */         // bright mown lawn pad at the dock root
    padW: 24, riprap: 0x8c8a84,   // pad length along the shore (m, west of the dock), rock colour
    boatsFrom: 9, catGap: 7.5, kayakGap: 2.4,   // boats in a row east of the dock (m along the shore)
    pineSlim: 0.62, pineTall: 1.2, behindKeep: 0.2,   // beach pines: width x, height x; share kept behind the beach/dock
  },
  forest: {
    baseDark: 0.62,            // trunk-end colour factor
    tipWarm: [1.12, 1.06, 0.9],   // tip colour factor (lighter, warmer)
    aoHeight: 0.15,            // share of tree height darkened at the ground
    aoStrength: 0.45,
    scaleJitter: 0.25, leanJitter: 0.06,   // ±25 % scale, ±0.06 rad lean
    base: 0x3a5228, tip: 0x4e6835,   // look 22: warm forest green crown base → sunlit tips (vertex colours re-hued, shading kept)
    hues: [[1, 1, 1], [0.97, 1.0, 0.94], [1.03, 1.03, 0.94]],   /* look 22: warm only (look 14: [1,1.04,.98] [.9,1.06,.97] [1.02,1.08,.9]) */   // look 14: fresher pine / spruce / sunlit sage (was [1,1,1] [.92,1.03,.95] [1.05,.98,.88])
    slim: 0.92, tall: 1.35,     // look 14: crown width x, height x (ponderosa: broader natural silhouette)
  },
  haze: {
    densityDay: 1.2e-4,   /* look 40: crisp sunlit far pines and shoreline (look 34: 1.8e-4) */   /* look 34: resort and pines stay crisp (look 33: 3.5e-4) */   /* look 33 (was 1.25e-4) */       // FogExp2: stronger layered haze
    heightFalloff: 140,        // m: haze thicker near the water than up the hills
    heightBoost: 1.4,          // extra density at the waterline (look 40: 1.4, was 1.8: the grey band low over the far lake)
    sunWarm: 0.08,   /* look 18: cool-blue haze (was 0.21) */             // look 15: was 0.35 (40 % less orange)
  },
  shore: {
    wetSandDark: 0.6, wetSandWidth: 1.8,   /* look 18: was 0.66 / 1.4 */   // m above the waterline (look 15: narrower, darker; was 0.72 / 2.2)
  },
  windows: { minGlow: 0.35, maxGlow: 1.25, warmJitter: 0.2 },

  // ---- pass 09: night -------------------------------------------------------------------------------
  night: {
    moonColor: 0xb8c8ec,       // cool blue-white
    moonIntensity: 1.1,        // ~0.25 of the day sun
    rimColor: 0x7d96c8,
    sailFloor: 0.08,           // the sail never goes darker than this share of its lit colour
    foamAlbedo: 0x8e98a8,      // dim blue-grey under the moon
    moonGlitter: 0.55,         // moon path boost: night glint gain × (1 + this)
    navRange: 4.5, navIntensity: 1.6,   // nav point lights (m, candela-ish)
    starsHorizonFade: [0.02, 0.22],     // sin(elevation): stars fade into the horizon haze
    foamLight: 0.5,            // night foam brightness factor (moon + sky lit, well under the moon glitter)
    fadeTime: 0.6,             // s: day/night switch fades through dark over this long, so it has no pop
  },

  // ---- pass 11: depth-buffer water (Grant's brief: Beer-Lambert, CDA palette, caustics, HDR glints) ----------
  depthWater: {
    on: true,                  // day only, near pass (≤ 320 m), needs the refraction pre-pass (WebGL2)
    // night: the near-body optics the moonlit water switches to (env.js setTimeOfDay). Same 3-zone structure as
    // the day values, dimmer and bluer so the near and far bodies agree at night (far body: NIGHT_WATER_OPTICS).
    night: { absorption: [0.55, 0.14, 0.30], shallowTint: 0x0e3a44, midTeal: 0x0a2e3a, deepEdge: 0x04101f },
    absorption: WATER_OPT === 2 ? [0.38, 0.068, 0.058] : [0.40, 0.072, 0.062], shallowTint: WATER_OPT === 2 ? 0x1fd4c4 : 0x22c8c4,   /* look 44: blue ≤ green so 1–3 m reads turquoise, not olive (was 0.38/0.075/0.095, 1ec5aa) */ midTeal: WATER_OPT === 2 ? 0x0b7f7c : 0x0d9460,   /* look 47c: 0x0a8f8c→0x0d9460 — emerald-green mid zone, distinctly different from cyan shallow and navy deep */ deepEdge: WATER_OPT === 2 ? 0x062d5e : 0x0a3d78,   /* look 44: turquoise mid, sapphire deep (was 0a9078 / 085070) */   /* look 43: the live build's smooth gradient back (look 38-42: 0.55/0.125/0.155, 1a7052 / 09736b / 032b45) */ tintMul: [0.88, 1.0, 1.1],   /* look 44 (was 0.90 / 1.0 / 1.05) */   /* look 43: shallow + mid tint x this (linear R,G,B): ~2.3 % darker, cooler / bluer, crisp mountain lake rather than tropical */ volume: { midRate: WATER_OPT === 2 ? 0.14 : 0.12, deepRate: WATER_OPT === 2 ? 0.085 : 0.065, distDarken: 0.0,   /* look 47c: midRate 0.24→0.12 — turquoise persists to ~8m (was gone by 3m), spacious shallow gradient; distDarken 0, deepRate 0.065 unchanged */   /* look 45: distDarken near-zero (was 0.45 → hard radial blue arc 55–220 m) */ ease: 4.0 },   /* look 43: dwVolume gradient rates (live look 35/36 values) */   /* look 38: = refractiveWater.js defaults again (one body near and far); look 36: 0.46/0.095/0.125, 2a6b48 / 0a6e63 / 042c40 */ /* look 36: clearer across the 60–90 m shelf (look 35: 0.58, 0.145, 0.185) */   /* look 35: Lake CdA freshwater (Grant), one body near and far (look 34: 0.40/0.065/0.038, 2ec4b6 / 0c8f8a / 04395e) */   /* look 33: exp ramps (no smoothstep shelf), emerald-turquoise mid, sapphire-teal deep (look 31: 0.42/0.068, 0x0c8c8e, 0x03243b) */ scatterRamp: { mid: 0.30, deep: 0.10, strength: 0.22 },   // look 33: scatter mixes 1 − exp(−d·k); added × (1 − exp(−0.22 d))
      /* look 31: three-zone scatter (look 30: 0x14d4c8 → 0x064e78, exp(−0.18 d)) */   /* look 30 (look 29: 0.38/0.062/0.040, 0x0a5882, 0x16c4be, 0.16) */   /* look 29 (look 27: 0.42/0.082/0.048, deep 0x083b54, no shallow) */ scatterBlend: 0.14,   /* look 27 (Grant): red fastest, green mid, blue deepest; body = mix(#083b54, bed·T, exp(−0.14·depth)) */   /* look 26: 0.55, 0.055, 0.065 + clear-shallow easing 0.7 / 1.5 m */   /* look 26: lakebed readable to ~6 m (20 ft); absorption eased in over the first ~1.5 m (crystal shallows) */   /* look 24 was 0.45, 0.085, 0.13: green carries furthest → emerald-jade near and mid (look 22: 0.46, 0.13, 0.15); look 22: blue > green → warm emerald-jade mid-depths; look 20: 0.52, 0.14, 0.11; look 20 (look 19: 0.45, 0.14, 0.08); look 19: per metre of WATER DEPTH (was 0.48, 0.16, 0.085 along the view ray) */
    deepBody: [0.025, 0.16, 0.24],     // look 19: linear in-scatter colour the body tends to as transmittance.g → 0 (look 20: superseded by deepTop/deepBottom)
    deepTop: 0x15705f, deepBottom: 0x072233, deepRange: [6, 24],   /* look 25: v35 jade kept near; deep areas sink to rich teal-navy #072233 (look 24: 15705f → 116470) */   /* look 24: brighter jade → lit teal with depth, no slate far water (look 22: #084052 both) */
    horizonSilver: 0xb8d0de, horizonPow: 4.5, horizonMix: 0.3,   /* look 24: was 0.55 (silver read grey under the sunset) */ horizonFrom: [250, 1500],   // look 22: far grazing angles brighten to silvery sky-blue
    objectClamp: 0.9,          // look 21: submerged objects (foils, hulls): no lakebed texture or caustics, highlights capped at sand × this
    refrMargin: 0.08,                  // look 20: refraction only bends in pixels at least this far (m, + 0.2 % of range) below the surface
    physical: true,                    // look 19: body = mix(deepBody, bed · T, T.g); no painted ramp, glow or weed tint   // 1/m along the view ray: red goes first (sand -> aqua-teal), blue last
    scatter: 0.75,             // 1/m: share of the depth colour = 1 - exp(-ray · scatter) (look 11b: 0.6 -> 0.75, per the oasis reference)
    scatterShallow: 0.16,      // look 12: ... in the first 0–2.5 m (clear: the sand shows through to the shoreline)
    clearTo: 2.5,              // look 12: m where the shallow scatter has ramped up to `scatter`
    bedNoise: 0.45,            // look 12: ± share of depth from sandbar / hollow noise (organic shallow-deep edge)
    shallowGlow: 0.35,         // look 11b: sunlit shallows (0.3–3 m) brighten by up to this share: the glowing teal over sand
    // depth colour anchors (m below the surface, sRGB hex): waterline is clear transmission
    anchors: [[1.0, 0x2d8a7e], [3.0, 0x1f8075], [5.0, 0x1b7a72], [9.0, 0x125f6a], [14.0, 0x0d4a5e]],   /* look 18: clear 0–3 m, jade #1b7a72 mid, Pacific teal #0d4a5e deep */   // look 17: bright shallows, CDA jade 2.5–6 m, then dark glacial teal-blue past 6 m (look 16: #2d8a7e 1 m, #1e6664 5 m, #0b3e54 12 m)
      // look 16: sunlit jade -> richer deep teal-blue (look 15: #2e7a6d 1 m, #1e6664 8 m, #134b5c 12 m)   // look 15: one jade-teal family (was look 14 #5b7c68 #297a70 #1f696b #144e66 #0f3d56)
    rampPow: 0.6, waterlineFade: 0.08,   /* look 30: alpha × smoothstep(0, 0.08 m) (was 0.35) */   // look 15: colour ramp eased in pow(depth, 0.6); alpha = smoothstep(0, 0.35 m, depth) at the waterline
      // look 14: NIC aerials (was #179994 #127882 #0a4663 #073552 #041f38)
    shelf: 0.037,   /* look 15: 3x longer shelf (was 0.11) */               // m of depth per m from shore where the terrain has no lake bed (it stops at ~2 m)
    bedDeep: 0x2a2820,         // lake bottom colour past the modelled bed
    fadeStart: 150, fadeEnd: 300,   // m: hands over to the shore-distance palette before the near pass ends
    refraction: 0.035,   /* look 30: × clamp(depth·0.5) (look 17–29: 0.05 × clamp(depth)) */          // uv bend of the bed and foils × clamp(waterDepth, 0, 1)
    caustics: { warmTint: WATER_OPT === 2 ? [1.0, 0.96, 0.80] : [1.0, 0.95, 0.82], weedCut: 0.3,   /* look 33: warm sunlight, −65 % over dark weed (was aqua tint) */ tint: 0x6be8d4, mean: WATER_OPT === 2 ? 0.05 : 0.2, contrast: WATER_OPT === 2 ? 1.25 : 0.9,   /* look 35: crisper ribbons (was 0.78) */ bedOnly: 0,   /* look 31: softer, and on plants / fish */ attenuation: 0.28,   /* look 31: exp(−0.28 d) (look 30: 0.22) */   /* look 30: exp(−0.22 d) (was 0.35) */   /* look 26: aqua tint, exp(−0.35·depth) (was 0.75), to 6 m */ strength: WATER_OPT === 2 ? 1.75 : 1.35,   /* look 45: −16 % (look 36: 1.6, Grant) */ shallowBoost: WATER_OPT === 2 ? 2.15 : 1.85,   /* look 45: −16 % (look 29/36: 2.2) */   /* look 16: was 1.5 */ scale: 0.68,   /* look 31: cells ×1.25 (was 0.85) */ speed: 0.5, maxDepth: 14,   /* look 33: exp(−0.28 d) alone, very wide tail (no 6.5 m line) */   /* look 31: fade out by 6.5 m (look 30: 12) */   /* look 30: soft fade to 12 m (was a 6 m cut) */ near: 140, width: WATER_OPT === 2 ? 0.14 : 0.22 },   // look 12: was 0.6 / 4 m / 90 m
    sss: { color: 0x18e0cc, strength: 0.15 },   /* look 35: #18e0cc (Grant) */   /* look 27: #18b8a8 (was #1ca8a2) */   // thin backlit crests toward the sun
    terrainInPrepass: true, terrainInPrepassLow: false,   // lake bed in the pre-pass (phones: estimated depth only)
  },
  glintHDR: {
    roughness: WATER_OPT === 2 ? 0.025 : 0.04,   /* look 25: tight GGX peak (look 18: 0.05) */   /* look 18: was 0.08 */           // GGX roughness of the crest facets (look 16: 0.08 for the steeper facets, was 0.06)
    peak: WATER_OPT === 2 ? 4.2 : 5.0,   /* look 16: was 4.0 */                 // display-referred peak (> bloom threshold, so only the sharpest crests bloom) (11b: was 3.2)
    gain: WATER_OPT === 2 ? 3.6 : 4.0, near: 600,   /* look 25: golden glitter path, peak gain > 3 out to 600 m (was 2.2 / 380 m) */   /* look 16: gain was 1.6 */   /* look 15: was 260 m (chop holds further out) */      // m: fades out by here (11b: was 1.0 / 160 m: sparkles across the whole near lake, as in the reference)
    capillary: [0.2, 0.17, 0.11], capLambda: [1.1, 0.32, 0.16],   // look 16: 3 layers, ~3x (look 15: 0.085 / 0.06 at 0.55 / 0.13 m)   // look 15: denser, stronger wind chop (was 0.05 / 0.034 at 0.9 / 0.22 m)
     // slope amplitude of the two extra non-aligned ripple layers (0.9 m chop, 0.22 m capillary) (look 12: was 0.028 / 0.016; no longer calmed with distance)
  },
  reflDark: 1.0,               // look 16: full sky Fresnel on the facets (look 14: 0.9)
  reflDesat: 0.0,   /* look 25: full-colour reflections as before look 14 (look 18–24: 0.1) */   /* look 18: pale-blue sky Fresnel (was 0.25) */   /* look 16: was 0.4 */             // look 14: near/mid reflections pulled toward neutral-teal (kills the purple sunset cast)
  _reflDarkWas: 0.82,              // near/mid Fresnel reflections (trees, sky, clouds) × this: darker, richer contrast
  grain: 0.017,                // film grain amplitude (post only, so never on the low/phone tier)

  // ---- pass 10: finish and performance ---------------------------------------------------------------
  quality: 'auto',             // 'auto' | 'high' | 'low' (quality.js picks; ?quality= overrides)
  bloom: {
    threshold: 1.2, knee: 0.12, strength: 0.5, radius: 0.45,   /* look 40 (threejs-bloom): above every tone-mapped surface (display-referred ≤ 1: sails, hulls, clouds, sky never bloom), so only the additive HDR water glints do; tighter radius. look 25: 0.85 / 0.06 / 0.4 / 0.6 */   /* look 25: soft bloom on the glints (was 0.92 / 0.38 / 0.5) */  // 11b: 0.28 / 0.42 -> soft halos round the glints;   // day: glints only (pass 11: radius 0.35 -> 0.42, softer glow)
    nightThreshold: 0.62, nightStrength: 0.34, nightRadius: 0.5,  // night: lamps, windows, nav lights, moon glitter
    lowScale: 0.5,                                               // low tier: half-resolution bloom
  },
  grade: {                     // lift / gamma / gain per time of day (display-referred, applied before sRGB)
    day: { lift: [0.012, 0.006, 0.018], gamma: [1.0, 1.0, 1.02], gain: [1.03, 1.0, 0.96], saturation: 1.08, contrast: 1.06 },   /* look 22: was saturation 1.04, no contrast */
    night: { lift: [0.0, 0.004, 0.014], gamma: [1.0, 1.0, 0.97], gain: [0.94, 0.98, 1.06], saturation: 0.94 },
  },
  vignette: { darkness: 0.2, offset: 1.05 },
  // Environment FX (Antigravity port): volumetric shadow-map godrays (godrays.js, three-good-godrays). These are the
  // defaults; the Environment FX panel (firewatchAtmosphere.js) drives them live per palette. ?godrays=0|debug
  godrays: {
    on: GODRAYS_OPT !== '0' && GODRAYS_OPT !== 'off' && GODRAYS_OPT !== 'false',
    debugSteps: GODRAYS_OPT === 'debug',
    color: 0xffecc2,
    density: 0.02,
    maxDensity: 0.34,
    distanceAttenuation: 0.3,
    addGain: 0.5,
    phasePower: 3.2,
    phaseFloor: 0.16,
    heightFalloff: 60,
    resolutionScale: 0.25,     // perf audit: 0.5 → 0.25 (the bilateral upsample keeps edges; ¼ the raymarch pixels)
    stepSize: 1.8,
    minSteps: 16,              // perf audit: 24 → 16
    maxSteps: 32,              // perf audit: 64 → 32
    blurVariance: 0.08,
    nightColor: 0x6c92cc,
    nightDensity: 0.006,
    nightMaxDensity: 0.16,
  },
  adaptive: {
    budgetMs: 1000 / 55,       // frame time budget (60 fps with margin)
    holdS: 2,                  // over budget this long → step the pixel ratio down
    step: 0.25, floor: 1,
    headroomMs: 1000 / 75,     // under this long enough → step back up
  },
};

export const FW_PRESETS = {
  1: {
    name: 'Shoshone Golden Hour',
    exposureDay: 1.02,
    hemi: { day: { sky: 0x6f6e98, ground: 0x4a3558, intensity: 0.36 } },   /* look 48: purple shadow fill (was ground 0x3d2d28) */
    haze: { densityDay: 1.5e-4,   /* screen-space shafts: −35 % so beams have dark air (was 2.3e-4) */ heightFalloff: 160, heightBoost: 1.55, sunWarm: 0.38 },
    daylight: {
      sunsetSky: false, elevation: 16, bearing: 235, sun: 0xffb974, sunIntensity: 4.5,
      sky: { zenith: 0x3b5074, mid: 0xd98676, horizon: 0xf29f60, horizonSun: 0xffc67d },
      rayleigh: 1.4, mie: 0.0052, mieG: 0.84, turbidity: 2.8, clouds: 0.28,
      cirrus: { amount: 0.45, height: 6800, scale: 2800, stretch: 5.5, angle: 0.5, cover: 0.48, soft: 0.18, drift: 1.4 },
      haze: 0xd99268, hazeMix: 1.0,
    },
    firewatch: {
      name: 'Shoshone Golden Hour',
      styleAmt: 0.92, midAt: 0.30, sunGlow: 0.28, sunCore: 0.85,
      cloudLit: [1.18, 0.88, 0.64], cloudShade: [0.34, 0.25, 0.34],
      fogNear: 0xd9986d, fogMid: 0xb67268, fogFar: 0xe69c6c, fogMidDist: 950, fogFarDist: 4200,
      orthoAmt: 0.58, orthoWarm: [1.06, 0.97, 0.86],
      rimCol: [1.15, 0.50, 0.16], treeWrap: 0.55,
      waterSigma: [0.34, 0.086, 0.32],
    },
    depthWater: {
      absorption: [0.36, 0.078, 0.092], shallowTint: 0x24b89c, midTeal: 0x0e6e68, deepEdge: 0x0c2842,
      tintMul: [0.96, 1.0, 0.94],
      caustics: { warmTint: [1.0, 0.86, 0.54], strength: 1.85, shallowBoost: 2.2 },
      sss: { color: 0x36d6a8, strength: 0.22 },
    },
    water: { crestSSS: { color: 0x36d6a8, intensity: 0.65 }, skyTint: 0.28 },
    waterChop: { facet: 0.38, troughAO: 0.58, facetShadow: 0x102138, troughOnBody: 0.78 },
    foam: { albedo: 0xf7ead8, sunTint: 0.78, shoreLace: { strength: 1.48, depth: 0.98, wetSand: 0x7a5f42 } },
    glintHDR: { roughness: 0.032, peak: 4.8, gain: 4.2, near: 750 },
    nicBeach: { sand: 0xd8b47c, lawnPad: 0x7b8c32 },
    forest: { baseDark: 0.56, tipWarm: [1.22, 1.04, 0.76], base: 0x2f4322, tip: 0x5c7232 },
    bloom: { threshold: 1.02, knee: 0.14, strength: 0.52, radius: 0.48 },
    grade: { day: { lift: [0.010, 0.005, 0.024], gamma: [1.01, 1.0, 0.99], gain: [1.03, 0.995, 0.955], saturation: 1.14, contrast: 1.09,   /* look 48: warm gain/lift halved (was gain 1.06/.99/.91, lift .014/.004/.022) */
      split: { shadows: 0x3a3060, shadowAmt: 0.22, highlights: 0xffd08a, highlightAmt: 0.10 } } },   /* look 48: split-tone */
    vignette: { darkness: 0.25, offset: 1.04 },
  },
  2: {
    name: 'Two Forks Alpine Morning',
    exposureDay: 1.02,
    hemi: { day: { sky: 0x5caed8, ground: 0x4e5f3a, intensity: 0.34 } },
    haze: { densityDay: 1.85e-4, heightFalloff: 170, heightBoost: 1.45, sunWarm: 0.20 },
    daylight: {
      sunsetSky: false, elevation: 32, bearing: 165, sun: 0xfff0ce, sunIntensity: 4.15,
      sky: { zenith: 0x1a5b9e, mid: 0x4ca8c8, horizon: 0xbce6dc, horizonSun: 0xf5e9c6 },
      rayleigh: 1.8, mie: 0.0036, mieG: 0.80, turbidity: 2.1, clouds: 0.26,
      cirrus: { amount: 0.50, height: 7200, scale: 2600, stretch: 5.8, angle: 0.65, cover: 0.50, soft: 0.16, drift: 1.5 },
      haze: 0x7ec2c2, hazeMix: 1.0,
    },
    firewatch: {
      name: 'Two Forks Alpine Morning',
      styleAmt: 0.90, midAt: 0.32, sunGlow: 0.20, sunCore: 0.62,
      cloudLit: [1.06, 1.04, 0.96], cloudShade: [0.24, 0.34, 0.42],
      fogNear: 0x98d4cc, fogMid: 0x5ca4b0, fogFar: 0xa2d6dc, fogMidDist: 1050, fogFarDist: 4600,
      orthoAmt: 0.60, orthoWarm: [1.02, 1.03, 0.95],
      rimCol: [0.92, 0.82, 0.34], treeWrap: 0.52,
      waterSigma: [0.36, 0.072, 0.32],
    },
    depthWater: {
      absorption: [0.38, 0.064, 0.062], shallowTint: 0x22e0c8, midTeal: 0x0c948c, deepEdge: 0x083b66,
      tintMul: [0.90, 1.02, 1.06],
      caustics: { warmTint: [1.0, 0.97, 0.76], strength: 1.80, shallowBoost: 2.2 },
      sss: { color: 0x26ebd4, strength: 0.20 },
    },
    water: { crestSSS: { color: 0x26ebd4, intensity: 0.65 }, skyTint: 0.22 },
    waterChop: { facet: 0.36, troughAO: 0.54, facetShadow: 0x062840, troughOnBody: 0.78 },
    foam: { albedo: 0xf2faf8, sunTint: 0.58, shoreLace: { strength: 1.46, depth: 0.96, wetSand: 0x85724e } },
    glintHDR: { roughness: 0.026, peak: 4.3, gain: 3.7, near: 650 },
    nicBeach: { sand: 0xdcc393, lawnPad: 0x739834 },
    forest: { baseDark: 0.58, tipWarm: [1.14, 1.12, 0.84], base: 0x2a4e26, tip: 0x5d8838 },
    bloom: { threshold: 1.12, knee: 0.12, strength: 0.48, radius: 0.44 },
    grade: { day: { lift: [0.004, 0.012, 0.016], gamma: [1.0, 1.01, 1.0], gain: [1.03, 1.01, 0.96], saturation: 1.15, contrast: 1.08 } },
    vignette: { darkness: 0.18, offset: 1.06 },
  },
  3: {
    name: 'Thorofare Alpenglow',
    exposureDay: 1.04,
    hemi: { day: { sky: 0x7a5c88, ground: 0x1e2b36, intensity: 0.38 } },
    haze: { densityDay: 2.55e-4, heightFalloff: 155, heightBoost: 1.65, sunWarm: 0.48 },
    daylight: {
      sunsetSky: false, elevation: 11, bearing: 248, sun: 0xff8c5a, sunIntensity: 4.75,
      sky: { zenith: 0x263156, mid: 0xa66280, horizon: 0xe67c6c, horizonSun: 0xff7e4c },
      rayleigh: 1.15, mie: 0.0062, mieG: 0.85, turbidity: 3.1, clouds: 0.32,
      cirrus: { amount: 0.48, height: 6500, scale: 2900, stretch: 5.5, angle: 0.42, cover: 0.52, soft: 0.19, drift: 1.3 },
      haze: 0xc97868, hazeMix: 1.0,
    },
    firewatch: {
      name: 'Thorofare Alpenglow',
      styleAmt: 0.94, midAt: 0.28, sunGlow: 0.34, sunCore: 0.95,
      cloudLit: [1.24, 0.72, 0.56], cloudShade: [0.30, 0.19, 0.34],
      fogNear: 0xc67c68, fogMid: 0x7b5170, fogFar: 0xd88272, fogMidDist: 850, fogFarDist: 3800,
      orthoAmt: 0.52, orthoWarm: [1.08, 0.92, 0.88],
      rimCol: [1.35, 0.44, 0.22], treeWrap: 0.58,
      waterSigma: [0.34, 0.088, 0.34],
    },
    depthWater: {
      absorption: [0.34, 0.082, 0.095], shallowTint: 0x1ea89a, midTeal: 0x0b5864, deepEdge: 0x101e3a,
      tintMul: [0.98, 0.96, 1.02],
      caustics: { warmTint: [1.0, 0.78, 0.50], strength: 1.80, shallowBoost: 2.15 },
      sss: { color: 0x26bca8, strength: 0.20 },
    },
    water: { crestSSS: { color: 0x26bca8, intensity: 0.62 }, skyTint: 0.34 },
    waterChop: { facet: 0.40, troughAO: 0.60, facetShadow: 0x0d162e, troughOnBody: 0.82 },
    foam: { albedo: 0xf8e2d6, sunTint: 0.84, shoreLace: { strength: 1.48, depth: 0.98, wetSand: 0x725242 } },
    glintHDR: { roughness: 0.036, peak: 5.2, gain: 4.5, near: 820 },
    nicBeach: { sand: 0xd4a678, lawnPad: 0x627c34 },
    forest: { baseDark: 0.52, tipWarm: [1.26, 0.96, 0.78], base: 0x223828, tip: 0x526a34 },
    bloom: { threshold: 0.96, knee: 0.14, strength: 0.58, radius: 0.52 },
    grade: { day: { lift: [0.020, 0.002, 0.026], gamma: [1.02, 0.99, 0.99], gain: [1.07, 0.96, 0.94], saturation: 1.18, contrast: 1.11 } },
    vignette: { darkness: 0.28, offset: 1.03 },
  },
};

function mergePreset(dst, src) {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) {
      mergePreset(dst[k], v);
    } else {
      dst[k] = v;
    }
  }
}
if (FW_PRESETS[FW_OPT]) mergePreset(LOOK, FW_PRESETS[FW_OPT]);

export default LOOK;
