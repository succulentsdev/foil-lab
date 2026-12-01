// course.js — autopilot for the shoreline loop off Lake Coeur d'Alene's north shore (pass 3, "course").
//
// The boat sails a beam reach on starboard tack (+x, bearing ~100°) from Yap-Keehn-Um Beach at NIC past
// City Park toward the Coeur d'Alene Resort, gybes ~200 m short of the floating boardwalk (pass 4: well before
// she points at the resort or the marina), i.e. GYBES (bears away
// toward the shore through dead downwind; sails flip, crew comes in off the wire, crosses and hooks on
// again on the new windward side; carves up onto the port reach), sails back −x toward NIC, gybes again,
// and loops forever. It only commands the sim's existing controls (twa, mainSheet, jibSheet, crewMode) and
// the tack-side hook in physics.js; the force model does all the sailing (the boat may come off its foils
// in the turn, as a real foiling H14 does).
//
// No three.js dependency; runs in node. World frame: world.js (+x bearing 100°, +z bearing 190°, wind from +z).
import { latLonToWorld } from './world.js';
import { CREW, MASS } from './constants.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const approach = (v, target, maxStep) => v + clamp(target - v, -maxStep, maxStep);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------------------------------------
// Analytic north shore (stand-in until terrain.js provides distanceToShore / isWater).
// Traced from the DEM water mask (assets/cda-near/mid.png) along the shore from the NIC sand spit by the
// river mouth (west face of the spit first), past the beach, City Park and downtown, round the resort spit
// and marina, to Tubbs Hill's west face. Lat/lon so it does not depend on WORLD_SCALE.
const SHORE_LL = [[47.680957,-116.798415],[47.678524,-116.799459],[47.677866,-116.800065],[47.677173,-116.800382],
  [47.676488,-116.800765],[47.675967,-116.800996],[47.675536,-116.801055],[47.675421,-116.800705],[47.675320,-116.800393],
  [47.675281,-116.800064],[47.675295,-116.799721],[47.675256,-116.799392],[47.675271,-116.799050],[47.675125,-116.798749],
  [47.675033,-116.798434],[47.675047,-116.798091],[47.675061,-116.797748],[47.675075,-116.797406],[47.674983,-116.797091],
  [47.674944,-116.796762],[47.674852,-116.796447],[47.674760,-116.796132],[47.674597,-116.795836],[47.674398,-116.795549],
  [47.674253,-116.795248],[47.674090,-116.794951],[47.673998,-116.794636],[47.673906,-116.794321],[47.673813,-116.794007],
  [47.673934,-116.793636],[47.673895,-116.793307],[47.673927,-116.792960],[47.673887,-116.792631],[47.674008,-116.792260],
  [47.673969,-116.791932],[47.673983,-116.791589],[47.673997,-116.791246],[47.674011,-116.790903],[47.673972,-116.790575],
  [47.673986,-116.790232],[47.674018,-116.789884],[47.673979,-116.789556],[47.673993,-116.789213],[47.673954,-116.788884],
  [47.673968,-116.788541],[47.673929,-116.788213],[47.673660,-116.787944],[47.673355,-116.787685],[47.673369,-116.787342],
  [47.673330,-116.787013],[47.673291,-116.786684],[47.673252,-116.786356],[47.673107,-116.786055],[47.672944,-116.785758],
  [47.672958,-116.785416],[47.672919,-116.785087],[47.672277,-116.784916],[47.671796,-116.784703],[47.671756,-116.784374],
  [47.672054,-116.783957],[47.672121,-116.783600],[47.672082,-116.783272],[47.671884,-116.782984],[47.671526,-116.782739],
  [47.671363,-116.782443],[47.671413,-116.782023],[47.669915,-116.782320],[47.666344,-116.783011]];

export function createAnalyticShore() {
  const line = SHORE_LL.map(([la, lo]) => latLonToWorld(la, lo));
  const first = line[0], last = line[line.length - 1];
  // land polygon = the shore line closed far to the north (−z)
  const poly = [...line, { x: last.x + 1, z: -4000 }, { x: first.x, z: -4000 }];
  function inside(x, z) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
    }
    return c;
  }
  function distanceToShore(x, z) { // world m, + on water, − on land
    let best = Infinity;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1], dx = b.x - a.x, dz = b.z - a.z;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      if (d < best) best = d;
    }
    return inside(x, z) ? -best : best;
  }
  return { distanceToShore, isWater: (x, z) => !inside(x, z), line };
}

// ---------------------------------------------------------------------------------------------
// Trim schedule: sheets (0 = fully eased … 100 = sheeted hard) for a true wind angle.
const TRIM = [[60, 86, 86], [75, 84, 84], [90, 80, 80], [105, 74, 74], [120, 64, 62], [140, 50, 46], [160, 38, 34], [180, 28, 24]];
export function trimFor(twa) {
  const a = clamp(twa, TRIM[0][0], 180);
  for (let i = 1; i < TRIM.length; i++) {
    if (a <= TRIM[i][0]) {
      const p = TRIM[i - 1], q = TRIM[i], t = (a - p[0]) / (q[0] - p[0]);
      return { mainSheet: lerp(p[1], q[1], t), jibSheet: lerp(p[2], q[2], t) };
    }
  }
  return { mainSheet: TRIM[TRIM.length - 1][1], jibSheet: TRIM[TRIM.length - 1][2] };
}

export const COURSE = {
  offset: 90,          // look 46: 90 m off shore = 12–15 ft corridor with new 3-zone shelf (was 45 m over old bathy)
  startOffset: 85,     // look 46: was 40 m (was 75 before look 36)
  offsetPreGybe: 120,  // look 46: was 80; wider pre-gybe line stays in the target depth band through the depower run
  preGybeRun: 160,     // m before the gybe mark where the wide set-up starts
  lookahead: 70,       // pure-pursuit look-ahead (m): heading error ≈ atan(cross-track / lookahead)
  probeAhead: 40,      // also read the shore distance this far ahead (anticipates the shore's bends)
  probeDock: 90,       // and the obstacles (docks, boardwalk) this far ahead
  upMax: 24,           // most the helm heads up from a beam reach on a leg (deg)
  downMax: 14,         // most it bears away on a leg (deg)
  legTwaRate: 6,       // deg/s helm rate on the legs
  bearAwayRate: 15,    // deg/s peak turn rate bearing away into the gybe
  carveRate: 12,       // deg/s heading up out of the gybe
  flipHold: 0.5,       // s running dead downwind while the main and jib cross over
  turnRamp: 1.0,       // s to roll the helm into the turn (rate ramps 0 → full)
  sheetRate: 28,       // %/s the crew can haul / ease
  towerStandoff: 25,   // the east gybe mark is at most this far short (−x) of the resort's Lake Tower…
  eastStandoff: 200,   // …and this far short of the start of the floating boardwalk (pass 4: gybe much sooner, on the
                       // approach to the marina, before she points at the resort; the turn itself is visible from there)
  gybeClear: 25,       // …and the whole gybe keeps this clear of land and of every obstacle (m)
  obstacleClear: 40,   // the legs pass docks/boardwalk at least this far off (m)
  boundsMargin: 40,    // m of margin round the loop in the setBounds capsule
  boundsOvershoot: 70, // m the turn may run on past a gybe mark (capsule ends; Manual only, Auto does not slide)
  nicStandoff: 50,     // west gybe mark this far west of the NIC beach point (off the spit tip)
  depower: true,       // slow down and settle onto the hulls before the turn (a touch-down gybe)
  depowerLead: 45,     // m before the gybe mark to start easing
  depowerSheet: 15,    // sheets eased to this (%): slow enough that she is well down on her hulls
  depowerRate: 14,     // %/s easing rate
  depowerMax: 7,       // s at most before turning anyway
  landFlight: 0.3,     // settled onto the hulls: flight below this…
  landHold: 0.6,       // …for this long (s)
  flyGuard: 0.6,       // bearing away: if flight climbs back above this…
  earlyFlipTwa: 150,   // bear-away: heeled to windward by more than earlyFlipHeel this deep → flip now
  earlyFlipHeel: 10,
  gybeShoreMin: 50,    // in the turn, closer than this to the shore or a mark (here or shoreProbe ahead): turn through briskly
  shoreProbe: 20,
  rescueCapAdd: 20,    // early bear-away rescue may sheet on to depowerSheet + this, no more (more power = she flies off toward the shore)
  rescueSheet: 25,     // carve rescue: sheet this much harder than the trim for the angle…
  rescueSheetRate: 50, // …at this rate (%/s)
  flyBackTwa: 105,     // …and head back up to this TWA while still flying
  flyHoldTwa: 128,     // …hold the turn at this TWA and keep easing until she settles
  flyGuardKt: 11,      // (only when she is really foiling, not lifted by a wave)
  carveHeelMax: 16,    // carve: leeward heel (deg) above which the sheets are eased instead of hauled on
  rescueHeel: 6,       // deg (+0.4 s × roll rate) of windward heel that makes the helm head back up
  rescueTwa: 135,      // past this TWA a windward roll is answered by turning on through the gybe…
  rescueRate: 20,      // …at this rate (deg/s; the helm's limit is 20)
  entryTwaMin: 95,     // before it, by heading back up, not above this TWA
  heelReach: 4,        // target leeward heel (deg) for the crew on a reach / coming out of the gybe
  heelSquare: -1,      // target heel arriving dead downwind (a touch to the old windward side)
  squareMax: 4,        // s at most running square waiting for the boat to come flat before the flip
  crewKHeelSquare: 0.25, // m per degree of heel error while running square
  crewArm: 4.4,        // m: heeling arm of the side force (sail CE above the foils' centre of lateral resistance)
  crewKHeel: 0.08,     // m of crew lever per degree of heel error
  crewKRate: 0.04,     // m per deg/s of roll rate (damping)
  crewHyst: 0.12,      // m hysteresis between positions
  crewDwell: 0.4,      // s between crew moves
  gybeSheetMin: 0,     // floor on the sheets through the gybe (0 = follow the trim table)
  keepOff: true,       // Manual helm: turn away from the shore / docks by itself (no scenery slide; pass 4)
  keepNear: 30,        // …when closer than this and heading in… (look 36: 30, was 50; she now sails 40–55 m off)
  keepProbe: 110,      // …or the shore/docks come within keepClear this far along the heading (gybe trigger)…
  keepHeadUpAt: 170,   // …(head-up trigger: this far ahead; same as keepGybeAt so the choice is made while both fit)
  keepGybeAt: 170,     // gybe trigger: the gybe needs room (≈45 m easing + the turn), so decide this far ahead
  keepClear: 15,       // m: a path is clear when every point on it is this far from land and obstacles
  keepMinTwa: 50,      // head up no further than this TWA (else gybe)
  keepRate: 14,        // deg/s helm rate heading up
  handBack: true,      // pass 2: Manual, about to hit the shore (the sailor steering on into it): Auto takes the helm
  handBackAt: 60,      // …when land/obstacles come within keepClear this far along the heading…
  handBackNear: 22,    // (look 36: was 35) …or she is this close and still closing; Auto then heads up or gybes away and rejoins the route
  handBackLock: 4,     // s after a hand-back during which helm input does not take her off Auto again (app.js)
  groundGuard: 8,      // last resort (the scenery no longer slides in Auto): closer than this to land → right her on the corridor
};

export function createCourse(sim, opts = {}) {
  const cfg = { ...COURSE, ...(opts.course || {}) };
  const stub = createAnalyticShore();
  let dist = opts.distanceToShore || stub.distanceToShore;
  let isWater = opts.isWater || stub.isWater;
  let points = opts.points || {};
  // optional man-made obstacles [{x, z, r}] (landmarks.obstacles: boardwalk, marina, NIC dock); read live, so
  // an array that is filled in later still counts. They are treated as more shore.
  let obstacles = opts.obstacles || [];
  function obstacleClear(x, z) {
    let d = Infinity;
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      if (ob && Number.isFinite(ob.x)) d = Math.min(d, Math.hypot(x - ob.x, z - ob.z) - (ob.r || 0));
    }
    return d;
  }
  // plain clearance from land and obstacles (m)
  function clearance(x, z) { return Math.min(dist(x, z), obstacleClear(x, z)); }
  // what the helm steers by: the shore distance, with each obstacle counted as shore that sits
  // (offset − obstacleClear) further out, so the line keeps `offset` off the beach and `obstacleClear` off a dock
  function helmDist(x, z, off) { return Math.min(dist(x, z), obstacleClear(x, z) + off - cfg.obstacleClear); }
  const onControls = opts.onControls || null;   // (partial controls) → UI mirror
  const onPhase = opts.onPhase || null;         // (phase, info) → HUD/toast

  const api = {
    enabled: false,
    phase: 'idle',             // 'idle' | 'reach-east' | 'gybe' | 'reach-west' | 'capsized'
    gybeStage: null,           // 'depower' | 'bear-away' | 'square' | 'flip' | 'carve' while phase === 'gybe'
    gybeEnd: null,             // 'east' | 'west'
    bounds: { ax: 0, az: 0, bx: 0, bz: 0, r: 0 },
    marks: { xW: 0, xE: 0 },     // gybe marks (x) and the corridor z there
    controls: {},              // last commanded control values
    log: [],                   // events {t, type, ...} (leg times, gybe durations)
    keeper: { mode: null, count: 0, last: null },   // Manual shore keeper: 'head-up' | 'gybe' while it is acting
    handBack: { count: 0, last: null },             // pass 2: Manual → Auto take-overs at the shore
    get keeping() { return !!(k || (manualGybe && g && g.keeper)); },
    start, stop, update, gybe, setShore, corridorZ, takeOver,
    distanceToShore: (x, z) => dist(x, z),
    clearance: (x, z) => clearance(x, z),
  };

  // ---- geometry ----------------------------------------------------------------------------------
  function shoreZ(x) {
    // z of the north shore at x: scan in from the open lake (+z) until the shore distance reaches 0
    let z = 600, prev = dist(x, z);
    for (; z > -1500; z -= 2) {
      const d = dist(x, z);
      if (d <= 0) return z + 2 * (0 - d) / (prev - d || 1);
      prev = d;
    }
    return -1500;
  }
  function corridorZ(x, off = cfg.offset) {
    // first z, walking out from the shore, where the shore AND every obstacle are at least `off` away
    const z0 = shoreZ(x);
    for (let z = z0; z < z0 + 800; z += 2) if (dist(x, z) >= off && obstacleClear(x, z) >= cfg.obstacleClear) return z;
    return z0 + off;
  }
  // will a gybe at mark x (dir +1 = east end, −1 = west end) stay ≥ gybeClear from land and obstacles?
  // Footprint from the sim: she eases from depowerLead before the mark, turns square about at the mark and
  // carves round ~30–40 m inshore of her approach line.
  function gybeFits(x, dir) {
    const zc = corridorZ(x, cfg.offsetPreGybe);
    for (let u = -cfg.depowerLead - 10; u <= 15; u += 5) {
      for (let v = -45; v <= 10; v += 5) if (clearance(x + dir * u, zc + v) < cfg.gybeClear) return false;
    }
    return true;
  }
  function computeMarks() {
    // fallbacks = landmarks.js points (terrain's unslid world frame) for when landmarks are not loaded
    const nic = points.nicBeach || { x: 286, z: -253 };        // Yap-Keehn-Um beach at NIC
    const tower = points.resortTower || { x: 1023, z: -178 };  // Coeur d'Alene Resort, Lake Tower
    // west mark: just west of the beach, off the NIC spit, moved east if a gybe there would not clear
    let xW = nic.x - cfg.nicStandoff;
    for (let i = 0; i < 40 && !gybeFits(xW, -1); i++) xW += 10;
    // east mark: sail on past the city docks toward the resort and gybe as close to it as the gybe fits,
    // clear of the shore, the boardwalk and the marina (obstacles), and not past the tower itself
    const bw = points.boardwalkStart || points.boardwalk || null;
    const xCap = Math.min(tower.x - cfg.towerStandoff, bw && Number.isFinite(bw.x) ? bw.x - cfg.eastStandoff : tower.x - cfg.eastStandoff + 10);
    let xE = xW + 300;
    for (let x = xCap; x >= xW + 300; x -= 5) if (gybeFits(x, 1)) { xE = x; break; }
    Object.assign(api.marks, { xW, xE, nic: { x: nic.x, z: nic.z }, tower: { x: tower.x, z: tower.z },
      zW: corridorZ(xW, cfg.offsetPreGybe), zE: corridorZ(xE, cfg.offsetPreGybe) });
    // capsule for terrain.setBounds round the whole loop incl. both gybe circles, with margin
    let zMin = Infinity, zMax = -Infinity;
    for (let x = xW - cfg.boundsOvershoot; x <= xE + cfg.boundsOvershoot; x += 10) {
      const zs = shoreZ(x), zc = corridorZ(x, cfg.offsetPreGybe);
      zMin = Math.min(zMin, Math.max(zs, zc - 90)); zMax = Math.max(zMax, zc + 30);   // the turn can carry her ~80 m inshore in chop
    }
    const zc = (zMin + zMax) / 2;
    const r = (zMax - zMin) / 2 + cfg.boundsMargin;
    // ends pulled in by r so the round caps sit just beyond the turns (overshoot + margin; a flying bear-away in chop
    // can carry her ~90 m past the mark)
    Object.assign(api.bounds, { ax: xW - cfg.boundsOvershoot - cfg.boundsMargin + r, az: zc, bx: xE + cfg.boundsOvershoot + cfg.boundsMargin - r, bz: zc, r });
    if (api.bounds.bx < api.bounds.ax) api.bounds.bx = api.bounds.ax;
  }
  function setShore(o = {}) {
    if (o.distanceToShore) dist = o.distanceToShore;
    if (o.isWater) isWater = o.isWater;
    if (o.points) points = o.points;
    if (o.obstacles) obstacles = o.obstacles;
    computeMarks();
  }
  computeMarks();

  // ---- control output ----------------------------------------------------------------------------
  const cmd = { twa: 90, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze' };
  let legTwa = 90;
  function send(changedMode) {
    const c = { twa: cmd.twa, mainSheet: cmd.mainSheet, jibSheet: cmd.jibSheet };
    if (changedMode) c.crewMode = cmd.crewMode;
    if (api.enabled && !sim.ctl.autoRake) c.autoRake = true;
    sim.setControls(c);
    Object.assign(api.controls, c);
    if (onControls) onControls(c);
  }
  function setPhase(p, info) {
    api.phase = p;
    api.log.push({ t: sim.st.t, type: p, ...(info || {}) });
    if (onPhase) onPhase(p, info || {});
  }

  // ---- state -------------------------------------------------------------------------------------
  let g = null;           // gybe state
  let legStartT = 0, capT = 0, manualGybe = false; // capT: frame seconds spent capsized
  let k = null;           // Manual shore-keeper head-up in progress { target, sent }
  let rejoin = false;     // pass 2: after a take-over, head out to the corridor before the next mark's gybe

  function start() {
    computeMarks(); rejoin = false;
    const px = api.marks.xW + 40;
    const pz = corridorZ(px, cfg.startOffset ?? cfg.offset);
    const tr = trimFor(90);
    Object.assign(cmd, { twa: 90, mainSheet: tr.mainSheet, jibSheet: tr.jibSheet, crewMode: 'trapeze' });
    legTwa = 90;
    // fix list step 2: Auto flies with the flight-rake schedule (physics.flightRake)
    sim.reset({ twa: 90, mainSheet: cmd.mainSheet, jibSheet: cmd.jibSheet, crewMode: 'trapeze', u0: 3, px, pz, tackSide: 1, autoRake: true });
    api.enabled = true; manualGybe = false; g = null; api.gybeStage = null; api.gybeEnd = null;
    legStartT = sim.st.t;
    send(true);
    setPhase('reach-east', { px, pz });
  }
  function stop() {
    api.enabled = false; manualGybe = false; k = null; api.keeper.mode = null;
    if (g && cmd.crewMode !== 'trapeze') { cmd.crewMode = 'trapeze'; sim.setControls({ crewMode: 'trapeze' }); if (onControls) onControls({ crewMode: 'trapeze' }); }
    g = null; api.gybeStage = null; api.gybeEnd = null;
    setPhase('idle');
  }
  // pass 2: Auto takes the helm where the boat is (no reset): on the leg toward the end the tack points at, heading
  // up when that clears the shore ahead on this tack, else straight into the autopilot's gybe; either way the leg
  // helm then brings her back out onto the route's corridor.
  function takeOver(o = sim.out, info = {}) {
    if (!(api.marks.xE > api.marks.xW)) computeMarks();
    k = null; api.keeper.mode = null; manualGybe = false;
    const side = sim.st.tackSide, dir = side > 0 ? 1 : -1;
    Object.assign(cmd, { twa: sim.ctl.twa, mainSheet: sim.ctl.mainSheet, jibSheet: sim.ctl.jibSheet, crewMode: sim.ctl.crewMode });
    legTwa = cmd.twa; legStartT = sim.st.t;
    api.enabled = true;
    let clearUp = false;
    for (let t = Math.round(cmd.twa) - 5; t >= cfg.keepMinTwa; t -= 5) if (!pathClear(o.px, o.pz, psiOf(t, side), cfg.keepProbe)) { clearUp = true; break; }
    const pastMark = (dir > 0 && o.px >= api.marks.xE - 30) || (dir < 0 && o.px <= api.marks.xW + 30);
    // a gybe bears away first (toward the shore on this route): close in, head up and out to the corridor first
    rejoin = !g && clearUp && (!pastMark || clearance(o.px, o.pz) < cfg.offset - 15);
    if (rejoin) setPhase(dir > 0 ? 'reach-east' : 'reach-west', { takeOver: true, ...info });
    else if (!g) beginGybe(side > 0 ? 'east' : 'west');
    else setPhase('gybe', { end: g.end, takeOver: true });
    return api;
  }
  // one gybe on demand (also with the autopilot off: helm returns to manual afterwards)
  function gybe() {
    if (g) return false;
    k = null; api.keeper.mode = null;
    if (!api.enabled) { manualGybe = true; cmd.twa = sim.ctl.twa; cmd.mainSheet = sim.ctl.mainSheet; cmd.jibSheet = sim.ctl.jibSheet; cmd.crewMode = sim.ctl.crewMode; }
    beginGybe(sim.st.tackSide > 0 ? 'east' : 'west');
    return true;
  }

  // ---- leg helm: pure pursuit on the shore-distance corridor -------------------------------------
  function legCommand(o, dir) {
    const { xW, xE } = api.marks;
    const toMark = dir > 0 ? xE - o.px : o.px - xW;
    const off = lerp(cfg.offset, cfg.offsetPreGybe, clamp(1 - toMark / cfg.preGybeRun, 0, 1));
    const dHere = helmDist(o.px, o.pz, off), dAhead = helmDist(o.px + dir * cfg.probeAhead, o.pz, off);
    // docks stick out of the corridor abruptly: see them coming from further ahead (obstacles only)
    const dDock = cfg.probeDock > 0 ? obstacleClear(o.px + dir * cfg.probeDock, o.pz) + off - cfg.obstacleClear : Infinity;
    const d = 0.5 * (dHere + Math.min(dAhead, dDock, dHere + 30));
    const e = d - off;                                      // + = too far out → bear away toward the shore
    let delta = Math.atan2(e, cfg.lookahead) * R2D;         // + = bear away
    delta = clamp(delta, -cfg.upMax, cfg.downMax);
    if (dHere < 40 || !isWater(o.px + dir * 50, o.pz) || clearance(o.px + dir * 50, o.pz) < 25) delta = -cfg.upMax - 6; // shore close: head up hard
    return 90 + delta;
  }

  function beginGybe(end) {
    g = { t0: sim.st.t, stage: cfg.depower ? 'depower' : 'bear-away', end, side: sim.st.tackSide, entryTwa: cmd.twa, landed: 0, rescues: 0, rate: 0, flipT: 0, squareT: 0, sheetCap: cmd.mainSheet, minKt: Infinity, offFoils: false };
    api.gybeStage = g.stage; api.gybeEnd = end;
    if (api.enabled) setPhase('gybe', { end, legTime: sim.st.t - legStartT });
  }

  // Crew placement by feel (used on the legs and through the gybe): the crew sits where its weight balances the
  // sails' heeling force (feed-forward from the side force), corrected by how the boat is heeling and rolling,
  // stepping between tramp / hike / trapeze (always on the windward side) with a short dwell. Coming in as the
  // side force fades away before the boat runs square is what stops the windward roll in a gybe.
  const CREW_STEPS = ['tramp', 'hike', 'trapeze'];
  const LEVERS = CREW_STEPS.map((m) => CREW.lever[m]);
  const crewW = MASS.crew * 9.81;
  let crewDwell = 0;
  function crewByFeel(dt, o, target, kHeel = cfg.crewKHeel) {
    const side = sim.st.tackSide;
    const heelLee = -o.roll * side * R2D, rateLee = -sim.st.p * side * R2D;
    const want = Math.max(0, o.sideF) * cfg.crewArm / crewW + kHeel * (heelLee - target) + cfg.crewKRate * rateLee;
    crewDwell += dt;
    let k = Math.max(0, CREW_STEPS.indexOf(cmd.crewMode));
    if (crewDwell > cfg.crewDwell) {
      if (k < 2 && want > (LEVERS[k] + LEVERS[k + 1]) / 2 + cfg.crewHyst) { k++; crewDwell = 0; }
      else if (k > 0 && want < (LEVERS[k - 1] + LEVERS[k]) / 2 - cfg.crewHyst) { k--; crewDwell = 0; }
    }
    if (CREW_STEPS[k] !== cmd.crewMode) { cmd.crewMode = CREW_STEPS[k]; return true; }
    return false;
  }

  // how fast she is going over to windward (deg of heel + damping), + = windward
  function windwardRoll(o) {
    const side = sim.st.tackSide;
    return o.roll * side * R2D + 0.4 * sim.st.p * side * R2D;
  }

  // clearance (shore and marks) a little ahead along the current heading, and here
  function shoreAhead(o) {
    const a = cfg.shoreProbe, x = o.px + Math.cos(o.heading) * a, z = o.pz - Math.sin(o.heading) * a;
    return Math.min(clearance(o.px, o.pz), clearance(x, z));
  }

  function doFlip() {
    sim.setTackSide(-g.side);           // wind crosses the stern: main and jib flip, crew crosses over
    g.stage = 'flip'; g.flipT = sim.st.t; api.gybeStage = 'flip'; crewDwell = 0;
    if (cmd.crewMode !== 'tramp') { cmd.crewMode = 'tramp'; return true; } // crosses in, onto the new windward tramp
    return false;
  }

  function gybeStep(dt, o) {
    let modeChanged = false;
    g.minKt = Math.min(g.minKt, o.speedKt);
    if (o.flight < 0.5) g.offFoils = true;
    const heelLee = -o.roll * sim.st.tackSide * R2D;
    if (g.stage === 'depower') {
      // ease both sheets on the reach so she slows and settles onto the hulls before the turn
      g.sheetCap = Math.max(cfg.depowerSheet, g.sheetCap - cfg.depowerRate * dt);
      modeChanged = crewByFeel(dt, o, cfg.heelReach);
      g.landed = o.flight < cfg.landFlight ? g.landed + dt : 0;     // settled for a moment (a wave can lift her)
      if (g.landed > cfg.landHold || sim.st.t - g.t0 > cfg.depowerMax) {
        g.stage = 'bear-away'; api.gybeStage = 'bear-away'; g.rate = 0;
        g.sheetCap = Math.min(g.sheetCap, cfg.depowerSheet);   // stay depowered through the turn even if she landed early
      }
    } else if (g.stage === 'bear-away') {
      g.rate = Math.min(cfg.bearAwayRate, g.rate + cfg.bearAwayRate * dt / cfg.turnRamp); // roll the turn in smoothly
      // never run square while still flying (no side force + crew to windward = windward roll on the foils):
      // if she has popped back up, hold the angle and keep easing until she settles again
      const flying = cfg.depower && o.flight > cfg.flyGuard && o.speedKt > cfg.flyGuardKt && sim.st.t - g.t0 < cfg.depowerMax + 6;
      const nearShore = shoreAhead(o) < cfg.gybeShoreMin;
      if (nearShore) {
        // drifting in toward the shore (chop can keep her flying through the turn): commit and turn through briskly
        g.rate = cfg.rescueRate; cmd.twa = Math.min(180, cmd.twa + g.rate * dt); g.shoreCommits = (g.shoreCommits || 0) + 1;
        g.sheetCap = Math.max(cfg.depowerSheet - 10, g.sheetCap - cfg.depowerRate * dt);
      } else if (windwardRoll(o) > cfg.rescueHeel && cmd.twa >= cfg.rescueTwa) {
        // going over to windward (side force gone, crew on the windward side) past the point of no return:
        // turn harder and gybe through it: after the flip that heel is to the new leeward side
        g.rate = cfg.rescueRate; cmd.twa = Math.min(180, cmd.twa + g.rate * dt); g.rescues++;
      } else if (windwardRoll(o) > cfg.rescueHeel) {
        // early in the turn: head back up a little and sheet on to load the rig again
        g.rate = 0; cmd.twa = Math.max(cfg.entryTwaMin, cmd.twa - cfg.carveRate * dt);
        g.sheetCap = Math.min(cfg.depowerSheet + cfg.rescueCapAdd, g.sheetCap + cfg.sheetRate * dt); g.rescues++;
      } else if (flying && cmd.twa >= cfg.flyHoldTwa) {
        // popped back up on the foils: come back up toward a beam reach (away from the shore) and ease right off until she settles
        g.rate = 0; cmd.twa = Math.max(cfg.flyBackTwa, cmd.twa - cfg.carveRate * dt);
        g.sheetCap = Math.max(cfg.depowerSheet - 10, g.sheetCap - cfg.depowerRate * dt);
      }
      else cmd.twa = Math.min(180, cmd.twa + g.rate * dt);
      // arrive square with the boat flat or a touch to the old windward side, so it is not heeled to the new windward side after the flip
      const target = lerp(cfg.heelReach, cfg.heelSquare, clamp((cmd.twa - 100) / 75, 0, 1));
      modeChanged = crewByFeel(dt, o, target);
      if (cmd.twa >= cfg.earlyFlipTwa && windwardRoll(o) > cfg.earlyFlipHeel) {
        // a wave has her going over to windward this deep: let the boom across now (by the lee) so the
        // crew and the rig load end up on the side she is heeling to
        cmd.twa = 180; modeChanged = doFlip() || modeChanged; g.earlyFlips = (g.earlyFlips || 0) + 1;
      } else if (cmd.twa >= 180) { g.stage = 'square'; g.squareT = sim.st.t; api.gybeStage = 'square'; }
    } else if (g.stage === 'square') {
      cmd.twa = 180;                         // running dead downwind for a moment while she comes flat
      modeChanged = crewByFeel(dt, o, cfg.heelSquare, cfg.crewKHeelSquare);  // the crew works hard to bring her flat
      if (heelLee <= cfg.heelSquare + 1.5 || sim.st.t - g.squareT > cfg.squareMax) {
        modeChanged = doFlip() || modeChanged;
      }
    } else if (g.stage === 'flip') {
      cmd.twa = 180;
      if (sim.st.t - g.flipT >= cfg.flipHold) { g.stage = 'carve'; g.rate = 0; api.gybeStage = 'carve'; }
    } else if (g.stage === 'carve') {
      const dir = g.side > 0 ? -1 : 1;     // new leg direction
      const exitTwa = api.enabled ? clamp(legCommand(o, dir), 72, 100) : clamp(g.entryTwa, 80, 110);
      g.rate = Math.min(cfg.carveRate, g.rate + cfg.carveRate * dt / cfg.turnRamp);
      g.overtrim = 0;
      if (windwardRoll(o) > cfg.rescueHeel) {       // heel to windward: come up harder and sheet on hard to load the rig
        g.rate = cfg.rescueRate; g.rescues++; g.sheetCap = 100; g.overtrim = cfg.rescueSheet;
      }
      if (shoreAhead(o) < cfg.gybeShoreMin) g.rate = cfg.rescueRate;   // close to the shore: carve up and away briskly
      cmd.twa = Math.max(exitTwa, cmd.twa - g.rate * dt);
      // power back on as she comes up, unless a gust/wave has her heeling hard to leeward: then ease (she is
      // still on the hulls here, coming out of a touch-down gybe, and would trip over the lee bow)
      if (heelLee > cfg.carveHeelMax && !g.overtrim) g.sheetCap = Math.max(cfg.depowerSheet + cfg.rescueCapAdd, g.sheetCap - cfg.rescueSheetRate * dt);
      else g.sheetCap = Math.min(100, g.sheetCap + cfg.sheetRate * dt);
      modeChanged = crewByFeel(dt, o, cfg.heelReach);               // hooks on and goes out as the power comes on
      if (cmd.twa <= exitTwa + 0.5) {
        const info = { end: g.end, duration: sim.st.t - g.t0, minKt: g.minKt, offFoils: g.offFoils };
        api.log.push({ t: sim.st.t, type: 'gybe-done', ...info });
        g = null; api.gybeStage = null; api.gybeEnd = null;
        legTwa = cmd.twa; legStartT = sim.st.t;
        if (manualGybe) { manualGybe = false; api.keeper.mode = null; return modeChanged; }
        setPhase(dir > 0 ? 'reach-east' : 'reach-west', info);
      }
    }
    return modeChanged;
  }

  // ---- per frame -----------------------------------------------------------------------------------
  function update(dt, o = sim.out) {
    if (!(dt > 0)) return api;
    if (!api.enabled && !manualGybe) { if (cfg.keepOff && opts.keeper !== false) keeper(dt, o); return api; }
    if (o.capsized) {
      // the physics freezes on a capsize; count frame time, then right the boat and carry on
      if (api.phase !== 'capsized') { setPhase('capsized'); capT = 0; g = null; manualGybe = false; api.gybeStage = null; api.gybeEnd = null; }
      capT += dt;
      if (capT > 3 && api.enabled) recoverHere(o);
      return api;
    }
    // last resort: Auto sails the fixed shoreline (terrain.setSlide(false)), so nothing else stops her at the beach
    if (api.enabled && cfg.groundGuard > 0 && clearance(o.px, o.pz) < cfg.groundGuard) {
      api.log.push({ t: sim.st.t, type: 'aground', x: o.px, z: o.pz });
      g = null; api.gybeStage = null; api.gybeEnd = null;
      recoverHere(o);
      return api;
    }
    let modeChanged = false;
    if (g) modeChanged = gybeStep(dt, o);
    else if (api.enabled) {
      const dir = api.phase === 'reach-west' ? -1 : 1;
      const lead = cfg.depower ? cfg.depowerLead : 0;   // start easing this far before the mark
      if (rejoin && clearance(o.px, o.pz) > cfg.offset - 15) rejoin = false;
      if (!rejoin && ((dir > 0 && o.px >= api.marks.xE - lead) || (dir < 0 && o.px <= api.marks.xW + lead))) {
        beginGybe(dir > 0 ? 'east' : 'west');
        modeChanged = gybeStep(dt, o);
      } else {
        const want = legCommand(o, dir);
        legTwa = approach(legTwa, want, cfg.legTwaRate * dt);
        cmd.twa = legTwa;
        // on the reach the crew lives on the wire; the sheet-playing in physics keeps her on her feet
        if (cmd.crewMode !== 'trapeze') { cmd.crewMode = 'trapeze'; modeChanged = true; }
      }
    }
    // sheets follow the angle at the rate the crew can work them
    const tr = trimFor(cmd.twa);
    if (g) {
      const ot = g.overtrim || 0;
      tr.mainSheet = Math.min(Math.max(tr.mainSheet + ot, cfg.gybeSheetMin), g.sheetCap, 100);
      tr.jibSheet = Math.min(Math.max(tr.jibSheet + ot, cfg.gybeSheetMin), g.sheetCap, 100);
    }
    const sr = (g && g.overtrim ? cfg.rescueSheetRate : cfg.sheetRate) * dt;
    cmd.mainSheet = approach(cmd.mainSheet, tr.mainSheet, sr);
    cmd.jibSheet = approach(cmd.jibSheet, tr.jibSheet, sr);
    send(modeChanged);
    return api;
  }

  // ---- Manual shore keeper -------------------------------------------------------------------------
  // In Manual the scenery no longer slides (terrain.setSlide(true, { guard: 8, coverage: true }) keeps only a
  // last-resort 8 m guard), so the boat turns away itself: heading up on the same tack when that clears the
  // shore and the docks, otherwise the autopilot's gybe, handed back on the new tack at the same (mirrored) TWA.
  const psiOf = (twa, side) => (side < 0 ? Math.PI - (twa - 90) * D2R : (twa - 90) * D2R);
  function pathClear(x, z, psi, len) {
    const cx = Math.cos(psi), cz = -Math.sin(psi);
    for (let s = 10; s <= len; s += 10) if (clearance(x + cx * s, z + cz * s) < cfg.keepClear) return s;
    return 0;
  }
  function shoreGrad(x, z) { // unit gradient of the clearance (toward open water)
    const h = 4, gx = clearance(x + h, z) - clearance(x - h, z), gz = clearance(x, z + h) - clearance(x, z - h), l = Math.hypot(gx, gz);
    return l > 1e-6 ? { x: gx / l, z: gz / l } : { x: 0, z: 1 };
  }
  function keeper(dt, o) {
    if (o.capsized) { k = null; api.keeper.mode = null; return; }
    // pass 2: the last line before the beach (where the scenery slide would kick in): hand the helm to Auto
    if (cfg.handBack && opts.onTakeover && !(manualGybe && g) && (!opts.canTakeOver || opts.canTakeOver())) {
      const c1 = clearance(o.px, o.pz), gr1 = shoreGrad(o.px, o.pz), tw1 = Math.cos(o.heading) * gr1.x - Math.sin(o.heading) * gr1.z;
      const ahead = c1 < cfg.keepClear ? 1 : pathClear(o.px, o.pz, o.heading, cfg.handBackAt);
      if ((ahead && tw1 < 0.25) || (c1 < cfg.handBackNear && tw1 < -0.1)) {
        api.handBack.count++; api.handBack.last = { t: sim.st.t, x: o.px, z: o.pz, clear: c1, ahead };
        api.log.push({ type: 'hand-back', ...api.handBack.last });
        takeOver(o, { handBack: true });
        opts.onTakeover(api.handBack.last);
        return;
      }
    }
    const side = sim.st.tackSide;
    if (k) {
      if (Math.abs(sim.ctl.twa - k.sent) > 0.01) { k = null; api.keeper.mode = null; return; } // the sailor steered: theirs again
      k.sent = approach(sim.ctl.twa, k.target, cfg.keepRate * dt);
      sim.setControls({ twa: k.sent }); api.controls.twa = k.sent; if (onControls) onControls({ twa: k.sent });
      if ((Math.abs(k.sent - k.target) < 0.01 && Math.abs(wrapPi(o.heading - psiOf(k.target, side))) < 4 * D2R) || sim.st.t - k.t0 > 15) {
        api.log.push({ t: sim.st.t, type: 'keep-done', twa: k.target }); k = null; api.keeper.mode = null;
      }
      return;
    }
    const twa = sim.ctl.twa, c0 = clearance(o.px, o.pz);
    const hit = c0 < cfg.keepClear ? 1 : pathClear(o.px, o.pz, o.heading, Math.max(cfg.keepProbe, cfg.keepGybeAt));
    const gr = shoreGrad(o.px, o.pz), toward = Math.cos(o.heading) * gr.x - Math.sin(o.heading) * gr.z;  // < 0: closing on it
    const closing = c0 < cfg.keepNear && toward < -0.1;
    if (!hit && !closing) return;
    // smallest head-up (same tack) that clears the path ahead and, near the shore, stops closing on it
    let target = null;
    for (let t = Math.round(twa) - 10; t >= cfg.keepMinTwa; t -= 5) {
      const psi = psiOf(t, side), away = Math.cos(psi) * gr.x - Math.sin(psi) * gr.z;
      if (!pathClear(o.px, o.pz, psi, cfg.keepProbe) && (c0 >= cfg.keepNear || away >= 0.05)) { target = Math.max(cfg.keepMinTwa, t - 5); break; }
    }
    if (target !== null) {
      if (!closing && !(hit && hit <= cfg.keepHeadUpAt)) return;            // not yet
      k = { target, sent: twa, t0: sim.st.t };
      api.keeper.mode = 'head-up'; api.keeper.count++; api.keeper.last = { t: sim.st.t, mode: 'head-up', from: twa, to: target, x: o.px, z: o.pz, clear: c0 };
      api.log.push({ type: 'keep', ...api.keeper.last });
      return;
    }
    // heading up cannot clear it (a point, a dock, the end of the bay ahead): gybe away, keep the sailor's TWA on the new tack
    manualGybe = true;
    Object.assign(cmd, { twa: sim.ctl.twa, mainSheet: sim.ctl.mainSheet, jibSheet: sim.ctl.jibSheet, crewMode: sim.ctl.crewMode });
    beginGybe(side > 0 ? 'east' : 'west');
    g.keeper = true;
    api.keeper.mode = 'gybe'; api.keeper.count++; api.keeper.last = { t: sim.st.t, mode: 'gybe', from: twa, x: o.px, z: o.pz, clear: c0 };
    api.log.push({ type: 'keep', ...api.keeper.last });
  }

  // after a capsize: right the boat where it is, on the corridor, pointing along the current leg
  function recoverHere(o) {
    const east = sim.st.tackSide > 0;
    const px = clamp(o.px, api.marks.xW + 20, api.marks.xE - 20);
    const pz = corridorZ(px, cfg.offset);
    const tr = trimFor(90);
    Object.assign(cmd, { twa: 90, mainSheet: tr.mainSheet, jibSheet: tr.jibSheet, crewMode: 'trapeze' });
    legTwa = 90;
    sim.reset({ twa: 90, mainSheet: cmd.mainSheet, jibSheet: cmd.jibSheet, crewMode: 'trapeze', u0: 2, px, pz, tackSide: east ? 1 : -1, autoRake: true });
    legStartT = sim.st.t;
    send(true);
    setPhase(east ? 'reach-east' : 'reach-west', { recovered: true });
  }

  return api;
}
