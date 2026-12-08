// Hobie 14 Turbo (modified, foiling) — structural constants.
// Hard-coded on purpose: none of these are UI controls.
// Frame for everything in this sim (boat-local, three.js style):
//   +x = forward (bow), +y = up, +z = starboard.  Units: metres, kg, seconds, radians.
//   Origin = bottom of the keel line, midships, on the boat centreline.
//   "Ride height" = height of the keel line above calm water (negative = hulls immersed).

export const KT = 0.514444;            // m/s per knot
export const LB = 0.45359237;          // kg per lb
export const FT2 = 0.09290304;         // m² per sq ft
export const G = 9.81;
export const RHO_WATER = 1000;         // fresh water (Lake Coeur d'Alene)
export const RHO_AIR = 1.225;

export const MASS = {
  total: 395 * LB,                     // 179.2 kg, boat + crew (Grant)
  crew: 68,                            // assumed share of the 395 lb
  get boat() { return this.total - this.crew; },
  Ipitch: 330,                         // kg·m² about CG (hulls + mast)
  Iroll: 200,                         // kg·m² about the centreline, boat alone; physics.js adds the crew's share
};

export const HULL = {
  length: 4.27,                        // m, overall
  halfLength: 2.135,
  centreZ: 0.92,                       // hull centrelines at z = ±0.92
  beamOverall: 2.34,
  depth: 0.44,                         // keel to sheer at midships
  deckY: 0.44,
  tramY: 0.58,                         // raised trampoline frame, ~14 cm above the decks (H14 Turbo)
  rockerBow: 0.30,                     // banana rocker: keel rises toward the ends
  rockerStern: 0.16,
  sheerBow: 0.76,                      // sheer line height at the bow (banana sheer)
  sheerStern: 0.57,
  maxHalfWidth: 0.19,                  // hull half-width scale; asymmetric: outboard 1.15×, inboard 0.62×
  outboardK: 1.15, inboardK: 0.62,
  crossbarX: [0.55, -1.55],
  waterplaneStiffness: 17658,          // N/m both hulls (≈ ρ g A_wp)
  springPointsX: [1.5, 0.0, -1.5],     // buoyancy sample stations per hull
};

export const RIG = {
  mastX: 0.55, mastBaseY: 0.58, mastTopY: 7.36,
  houndsY: 5.88,
  mastRadius: [0.040, 0.030],          // base, tip
  forestayTack: [2.05, 0.70, 0],       // bow strut / bridle point
  shrouds: [[-0.15, 0.47, 1.16], [-0.15, 0.47, -1.16]],
  mainArea: 112 * FT2,                 // 10.41 m²  (Grant)
  jibArea: 34.44 * FT2,                // 3.20 m²   (Grant)
  // Boomless main: tack at the mast foot, clew sheeted to the rear crossbar traveller.
  mainTack: [0.55, 1.13, 0],
  mainHeadY: 7.28,
  mainClew: [-1.55, 1.13, 0],          // at zero sheet angle
  mainRoach: 0.52,
  mainCE: [-0.15, 3.18, 0],            // centre of effort (for heel moment)
  ceAftX: 0.25,                        // helm balance (dynamic yaw only): mast raked aft moves both CEs this far back
  // Roller-furling jib
  jibTack: [2.00, 0.74, 0],
  jibHead: [0.80, 5.83, 0],
  jibClew: [0.65, 1.10, 0],
  jibCE: [1.15, 2.55, 0],
  stripes: [ // main sail bands from the head down (fraction of luff height from foot), colours from the preview
    { from: 0.86, to: 1.00, color: 0x2b4c9b },
    { from: 0.72, to: 0.86, color: 0xf2c200 },
    { from: 0.55, to: 0.72, color: 0xf08a00 },
    { from: 0.34, to: 0.55, color: 0xd63a2f },
    { from: 0.00, to: 0.34, color: 0x2b4c9b },
  ],
  jibColor: 0xf2c200,
  // Sail cloth look (boat.js shader): cross-cut Dacron panels, back-lit transmission.
  cloth: {
    panel: 0.9,                        // m, nominal panel width (seams split each colour band evenly)
    seamHalfW: 0.009,                  // m, half width of a seam overlap (double cloth)
    tapeLuff: 0.045, tapeLeech: 0.025, tapeFoot: 0.025, // m, edge tapes / luff sleeve
    trans: 0.30,                       // diffuse transmission of the dyed cloth at full daylight
    transLobe: 1.6,                    // extra forward-scatter when looking toward the sun through the sail
    seamSlopeMain: 0.03, seamSlopeJib: 0.04, // seam tilt (luff-height fraction across the chord)
  },
  // Camber (draft depth / chord at mid-height) vs trim and true wind speed.
  //   depth = base - trimK*trim - windK*clamp((tws_kt-6)/12, 0, 1); trim 1 = sheeted hard, 0 = fully eased
  camberMain: { base: 0.126, trimK: 0.025, windK: 0.017, posHard: 0.40, posEased: 0.47 },
  camberJib: { base: 0.120, trimK: 0.024, windK: 0.016, posHard: 0.38, posEased: 0.44 },
};

export const CREW = {
  // Lateral lever arm (m) from the centreline for each position.
  lever: { tramp: 0.6, hike: 1.4, trapeze: 2.2 },
  xRange: [-1.3, 0.4],                 // fore/aft slider range on the tramp
  cgBoatX: -0.10,                      // boat-only CG
  cgBoatY: 0.60,
};

export const RUDDER = {
  x: -2.195, z: 0.92,                 // pintle line just aft of the transom (stern at x -2.135)
  tipY: -0.85,
  elevatorSpan: 0.54, elevatorChord: 0.095,
  elevatorRake: -0.5 * Math.PI / 180,   // fixed elevator incidence
};

export const COLORS = {
  hull: 0xedeae2, hullDeck: 0xdcd8ce, hullKeel: 0x3a444c, rubStrake: 0x2456c8,
  tramp: 0x23282c, mast: 0x1f2937, rigging: 0x374151, crossbar: 0x6b7280,
  foil: 0x94a3b8, foilWet: 0x5b7a8c,
  crewSuit: 0x2b3440, crewVest: 0xe8622c, crewSkin: 0xd9a066,
  waterDeep: 0x06121f, waterMid: 0x0b2e47, waterHorizon: 0x1a3049,
  skyTop: 0x03060d, skyMid: 0x081120, skyHorizon: 0x12233a,
  glitter: 0xdce6f5, foam: 0xe6f2fa,
  accent: 0xe67e22, ink: 0xede8dc, muted: 0x8a929b,
};

export const SIM = {
  hz: 120,                             // fixed physics step
  windRange: [4, 22],                  // kts
  twaRange: [40, 180],                 // deg
};

// ---- Boat classes (selectable in the UI; physics.setBoatClass applies one). The Hobie is the base: the other
// profiles override MASS / HULL / RIG / CREW / RUDDER / physics HYDRO keys in place and bring their own foils.
// foil.main / foil.rudder: polylines [[z, y], ...] in the boat frame for the STARBOARD side (port mirrors), at x.
//   centre: one centreline appendage (not mirrored). cant { upKt, downKt }: above upKt the windward main foil is raised clear
//   (AC75 arm / AC50 board) so only the leeward one acts; both go back down below downKt (displacement sailing). rideCtl: flap ride-height controller on the main wing (target keel height m,
//   kp rad/m, kd rad/(m/s), kh rad of flap off per rad of windward heel, max rad), as the AC75 FCS / AC50 board
//   rake. The AC75 sails with the windward arm always up (cant upKt 0). rig.cdK: sail drag factor
//   (twin-skin main / rigid wing are cleaner than the Hobie's soft Dacron); hydro.cd0: big, high-Re foil sections.
export const BOAT = { id: 'hobie' };
export const BOAT_CLASSES = {
  hobie: { id: 'hobie', name: 'Hobie 14 Turbo', short: 'Hobie', sub: 'Foiling cat' },
  // Hobie 16: the Hobie 14's soft-rig cat scaled up (5.04 m, 2.41 m beam, 8.08 m mast), no foils. As the Hobie 14's
  // 'No foils' setup, the asymmetric hulls' lateral plane stands in as a short, long-chord strut per side; twin kick-up
  // rudders with no elevators. Frame on 0.16 m pylons (tramp 0.85 m above the keel line). Inertia scaled from the
  // Hobie 14 by mass × length² (pitch) and mass × hull spacing² (roll). Model: scripts/boat-pipeline/build_hobie-16.py.
  hobie16: {
    id: 'hobie16', name: 'Hobie 16', short: 'H16', sub: 'Beach cat, no foils', mode: 'displacement',
    mass: { total: 213, crew: 68, Ipitch: 550, Iroll: 285 },   // 145 kg boat + one 68 kg sailor
    hull: { count: 2, length: 5.04, halfLength: 2.52, centreZ: 1.005, beamOverall: 2.41, depth: 0.57, deckY: 0.57, tramY: 0.85,
      rockerBow: 0.18, rockerStern: 0.185, waterplaneStiffness: 19000, springPointsX: [1.6, 0.0, -1.6], crossbarX: [0.49, -1.52] },
    rig: { type: 'soft', mainArea: 13.94, jibArea: 5.12, mainCE: [-0.36, 3.97, 0], jibCE: [1.24, 3.1, 0], mastX: 0.49, mastBaseY: 0.90, mastTopY: 8.96, ceAftX: 0 },
    crew: { lever: { tramp: 0.7, hike: 1.5, trapeze: 2.3 }, xRange: [-1.5, 0.3], cgBoatX: -0.15, cgBoatY: 0.75 },
    rudder: { x: -2.59, z: 1.005, tipY: -0.45, elevatorSpan: 0, elevatorChord: 0.095, elevatorRake: 0 },
    hydro: { hullWetAreaPt: 0.62, platformCdA: 1.3 },
    foil: { x: 0.49, main: [[[0.83, 0.20], [0.83, -0.22]]], chords: [[1.3]], kinds: [['strut']],
      rudder: { x: -2.59, z: 1.005, yTop: 0.25, tipY: -0.45, chord: 0.22, elevSpan: 0, elevChord: 0 } },
  },
  // ILCA 7: non-foiling planing monohull. Centreline + ±0.42 m buoyancy points (16 % of the waterplane each side: the
  // points sit at the keel, so they must also cover the CG height above it) give GM ≈ 0.45 m of form stability; the sailor's hiking does the rest. Planing lift above Fr 0.55 lifts the bow onto a plane.
  ilca: {
    id: 'ilca', name: 'ILCA 7 (Laser)', short: 'ILCA', sub: 'Dinghy, no foils', mode: 'displacement-planing',
    mass: { total: 138, crew: 79, Ipitch: 180, Iroll: 120 },   // 59 kg hull + 79 kg sailor
    hull: { count: 1, length: 4.23, halfLength: 2.115, centreZ: 0, beamOverall: 1.39, depth: 0.40, deckY: 0.40, tramY: 0.40,
      rockerBow: 0.16, rockerStern: 0.03, waterplaneStiffness: 24000, springPointsX: [1.3, 0.0, -1.4],
      springPointsZ: [-0.42, 0, 0.42], springWeightsZ: [0.16, 0.68, 0.16] },
    rig: { type: 'soft', mainArea: 7.06, jibArea: 0, mainCE: [-0.25, 2.75, 0], jibCE: [0.8, 1.5, 0], mastX: 0.75, mastTopY: 6.45, ceAftX: 0 },
    crew: { lever: { tramp: 0.25, hike: 0.95, trapeze: 1.25 }, xRange: [-1.5, 0.1], cgBoatX: -0.1, cgBoatY: 0.25,   // trapeze = hard hike
      autoHike: { upwindDeg: 13, reachDeg: 4, rate: 0.12, min: 0.2 } },
    rudder: { x: -2.15, z: 0, tipY: -0.68, elevatorSpan: 0, elevatorChord: 0.1, elevatorRake: 0 },
    hydro: { waveHump: 0.045, waveHumpFr: 0.42, waveHumpW: 0.12, waveBase: 0.008, hullWetAreaPt: 0.32, refDraft: 0.08, buoyZeta: 0.5,
      platformCdA: 0.70, autoEaseStartDeg: 18, yawRateMax: 0.5, turnHeelGain: 0.5,
      planing: { liftK: 1.6, frStart: 0.45, frFull: 0.75, xCP: 0.1, cl0: 0.06, clPitch: 0.8, pitchMax: 0.14, pitchBias: 0.5, trimEq: 0.07 } },
    foil: { centre: true, x: 0.10, main: [[[0, 0.05], [0, -0.82]]], chords: [[0.26]], kinds: [['strut']],
      rudder: { x: -2.15, z: 0, yTop: 0.15, tipY: -0.68, chord: 0.22, elevSpan: 0, elevChord: 0 } },
  },
  // AC75: foiling monohull, canting ballast T-foil arms (1.35 t each, windward one swung up and out), twin-skin main,
  // flap ride-height controller on the leeward T wing.
  ac75: {
    id: 'ac75', name: 'AC75', short: 'AC75', sub: 'Foiling monohull', mode: 'active-foil',
    mass: { total: 6900, crew: 700, Ipitch: 240000, Iroll: 95000 },
    hull: { count: 1, length: 20.7, halfLength: 10.35, centreZ: 0, beamOverall: 5.0, depth: 1.8, deckY: 1.8, tramY: 1.9,
      rockerBow: 0.9, rockerStern: 0.12, waterplaneStiffness: 300000, springPointsX: [7.0, 0.0, -7.5],
      springPointsZ: [-1.75, 0, 1.75], springWeightsZ: [0.15, 0.70, 0.15] },
    rig: { type: 'double-wing', trim: 'awa', mainArea: 145, jibArea: 85, mainCE: [-1.0, 13.0, 0], jibCE: [5.8, 9.5, 0], mastX: 1.8, mastTopY: 28.5, ceAftX: 0,
      sailPolar: { clMax: 1.65, alphaPeak: 0.28, cd0: 0.028, kInduced: 0.048, luffAlpha: 0.03 } },
    crew: { lever: { tramp: 1.45, hike: 1.45, trapeze: 1.45 }, xRange: [-3.0, 1.0], cgBoatX: -0.6, cgBoatY: 1.2 },
    rudder: { x: -10.0, z: 0, tipY: -2.8, elevatorSpan: 2.1, elevatorChord: 0.28, elevatorRake: 0 },
    hydro: { hullLatK: 1.0,   // dynamic yaw: the big monohull keeps its full lateral hull grip (it carries her hull-down)
      waveHump: 0.02, waveHumpFr: 0.55, waveHumpW: 0.20, waveBase: 0.0, hullWetAreaPt: 6.7, refDraft: 0.35, buoyZeta: 0.5,
      platformCdA: 4.2, cd0: 0.0045, kInduced: 0.045, wingCL0: 0.25, autoEaseStartDeg: 3.5, autoEaseDispDeg: 16, twistCE: 0.6, yawRateMax: 0.18, turnHeelGain: 0.3 },
    foil: { cant: { mode: 'arms', upKt: 12, downKt: 8, travel: 2.0, bothDownT: 2.5, armMass: 1350 }, x: 1.0,
      rideCtl: { target: 1.45, kp: 0.10, kd: 0.08, ki: 0.04, kh: 0, max: 0.14, rake0: 2, heelT: 0, pitchT: 0.8 },
      main: [[[2.3, 0.5], [2.8, -0.567], [3.3, -1.633], [3.8, -2.7]], [[1.8, -2.7], [3.8, -2.7], [5.8, -2.7]]],
      chords: [[0.6, 0.6, 0.6], [0.5, 0.5]], kinds: [['strut', 'strut', 'strut'], ['wing', 'wing']],
      rudder: { x: -10.0, z: 0, yTop: 0.4, tipY: -2.8, chord: 0.45, elevSpan: 2.1, elevChord: 0.28 } },
  },
  // AC40: the AC75 scaled to 11.8 m for four crew (two helms, two trimmers; Youth / Women's Cups, preliminary regattas).
  // ~2,000 kg + crew, 3.38 m beam, 17.92 m D-section mast, twin-skin 63 m² main + 32 m² J2 (38 m² J1), canting T-foil
  // arms (build_ac40.py: cant axis x −0.05, z ±1.17, 0.56 m up; the arm swings ~19° outboard down to a 2.5 m T wing at
  // 3.35 m depth, chord 0.46 → 0.14) on battery hydraulics with an autopilot holding flight (the flap ride controller);
  // transom T rudder 2.4 m deep, 1.3 m elevator. Inertia, waterplane, areas and arm mass scaled from the AC75.
  // Sources: Wikipedia AC40, McConaghy / boats.com (≈2,000 kg, LOA, beam, draft), ETNZ polars via Yachting World
  // (≈26 kt at 46° upwind in light air), Ancasta (controls).
  ac40: {
    id: 'ac40', name: 'AC40', short: 'AC40', sub: 'Four-crew foiling mono', mode: 'active-foil',
    mass: { total: 2350, crew: 340, Ipitch: 26500, Iroll: 14800 },
    hull: { count: 1, length: 11.8, halfLength: 5.9, centreZ: 0, beamOverall: 3.38, depth: 1.56, deckY: 1.56, tramY: 1.6,
      rockerBow: 0.52, rockerStern: 0.07, waterplaneStiffness: 116000, springPointsX: [4.0, 0.0, -4.3],
      springPointsZ: [-1.18, 0, 1.18], springWeightsZ: [0.15, 0.70, 0.15] },
    rig: { type: 'double-wing', trim: 'awa', mainArea: 63, jibArea: 32, mainCE: [-0.6, 8.4, 0], jibCE: [3.5, 6.1, 0], mastX: 0.4, mastTopY: 19.1, ceAftX: 0,
      sailPolar: { clMax: 1.65, alphaPeak: 0.28, cd0: 0.028, kInduced: 0.048, luffAlpha: 0.03 } },
    crew: { lever: { tramp: 1.0, hike: 1.0, trapeze: 1.0 }, xRange: [-2.0, 0.6], cgBoatX: -0.4, cgBoatY: 1.0 },
    rudder: { x: -6.02, z: 0, tipY: -2.4, elevatorSpan: 1.3, elevatorChord: 0.15, elevatorRake: 0 },
    hydro: { hullLatK: 1.0, waveHump: 0.02, waveHumpFr: 0.55, waveHumpW: 0.20, waveBase: 0.0, hullWetAreaPt: 2.2, refDraft: 0.2, buoyZeta: 0.5,
      platformCdA: 1.7, cd0: 0.0045, kInduced: 0.045, wingCL0: 0.25, autoEaseStartDeg: 3.5, autoEaseDispDeg: 16, twistCE: 0.6, yawRateMax: 0.25, turnHeelGain: 0.3 },
    foil: { cant: { mode: 'arms', upKt: 12, downKt: 8, travel: 1.5, bothDownT: 2.0, armMass: 400 }, x: -0.05,
      rideCtl: { target: 1.0, kp: 0.10, kd: 0.08, ki: 0.04, kh: 0, max: 0.14, rake0: 2, heelT: 0, pitchT: 0.8 },
      main: [[[1.172, 0.56], [1.62, -0.75], [2.07, -2.05], [2.518, -3.35]], [[1.27, -3.35], [2.518, -3.35], [3.77, -3.35]]],
      chords: [[0.6, 0.57, 0.53], [0.34, 0.34]], kinds: [['strut', 'strut', 'strut'], ['wing', 'wing']],
      rudder: { x: -6.02, z: 0, yTop: 0.7, tipY: -2.4, chord: 0.3, elevSpan: 1.3, elevChord: 0.15 } },
  },
  // AC50: foiling wing-sail catamaran. L boards with the windward one retracted 2.4 m up its case, flap ride control.
  ac50: {
    id: 'ac50', name: 'AC50', short: 'AC50', sub: 'Foiling wing cat', mode: 'active-foil',
    mass: { total: 2400, crew: 550, Ipitch: 42000, Iroll: 28000 },   // 6 sailors on the windward hull
    hull: { count: 2, length: 15.0, halfLength: 7.5, centreZ: 3.9, beamOverall: 8.48, depth: 1.3, deckY: 1.3, tramY: 1.35,
      rockerBow: 0.5, rockerStern: 0.1, waterplaneStiffness: 165000, springPointsX: [5.2, 0.0, -5.4] },
    rig: { type: 'wing', trim: 'awa', mainArea: 102, jibArea: 28, mainCE: [-0.5, 11.5, 0], jibCE: [4.5, 8.0, 0], mastX: 1.0, mastTopY: 23.6, ceAftX: 0,
      sailPolar: { clMax: 1.75, alphaPeak: 0.28, cd0: 0.025, kInduced: 0.045, luffAlpha: 0.02 } },
    crew: { lever: { tramp: 3.6, hike: 3.9, trapeze: 4.1 }, xRange: [-2.5, 1.0], cgBoatX: -0.4, cgBoatY: 1.2 },
    rudder: { x: -7.2, z: 3.9, tipY: -2.2, elevatorSpan: 1.2, elevatorChord: 0.22, elevatorRake: 0 },
    hydro: { waveHump: 0.02, waveHumpFr: 0.60, waveHumpW: 0.18, waveBase: 0.0, hullWetAreaPt: 9, refDraft: 0.25, buoyZeta: 0.5,
      platformCdA: 3.2, cd0: 0.0045, kInduced: 0.045, wingCL0: 0.22, autoEaseStartDeg: 5, autoEaseDispDeg: 9, twistCE: 0.6, yawRateMax: 0.25, turnHeelGain: 0.3 },
    foil: { cant: { mode: 'retract', yOffset: 2.4, upKt: 12, downKt: 9, travel: 1.5, bothDownT: 1.0 }, x: 1.0,
      rideCtl: { target: 1.25, kp: 0.12, kd: 0.08, ki: 0.05, kh: 0, max: 0.14, rake0: 2, heelT: 2, pitchT: 0.8 },
      main: [[[3.9, 0.6], [3.9, -0.8], [3.9, -2.2]], [[3.9, -2.2], [2.95, -2.25], [2.0, -2.3]]],
      chords: [[0.42, 0.42], [0.42, 0.42]], kinds: [['strut', 'strut'], ['wing', 'wing']],
      rudder: { x: -7.2, z: 3.9, yTop: 0.3, tipY: -2.2, chord: 0.3, elevSpan: 1.2, elevChord: 0.22 } },
  },
  // F50 (SailGP, T-foil era 2025–): the AC50 rebuilt as a strict one-design. 2,400 kg boat + crew to the 438 kg limit,
  // 15.0 m hulls on 8.8 m beam (centres ±3.94), 24 m all-purpose wing on the AC50 planform (≈100 m²) + 28 m² jib. Since
  // 2025 the boards are T-foils (case x 1.55, z ±3.84; 0.55 m strut chord, 2.36 m wing at 2.55 m depth, chord 0.64 → 0.30)
  // and the T rudders hang 2.05 m deep with 1.50 m elevators (build_f50.py). Board and rudder pitch are actively
  // controlled (flight controller): the AC50's flap ride controller; the windward board lifts clear when flying.
  // Inertia from the AC50 by mass. Sources: SailGP (F50 explained, T-foils 2025), Rolex SailGP (2,400 kg), Wikipedia.
  f50: {
    id: 'f50', name: 'F50 (SailGP)', short: 'F50', sub: 'T-foil wing cat', mode: 'active-foil',
    mass: { total: 2840, crew: 438, Ipitch: 49700, Iroll: 33100 },
    hull: { count: 2, length: 15.0, halfLength: 7.5, centreZ: 3.94, beamOverall: 8.8, depth: 1.38, deckY: 1.38, tramY: 1.45,
      rockerBow: 0.5, rockerStern: 0.1, waterplaneStiffness: 170000, springPointsX: [5.2, 0.0, -5.4] },
    rig: { type: 'wing', trim: 'awa', mainArea: 100, jibArea: 28, mainCE: [-0.5, 11.8, 0], jibCE: [3.9, 8.0, 0], mastX: 0.55, mastTopY: 25.4, ceAftX: 0,
      sailPolar: { clMax: 1.75, alphaPeak: 0.28, cd0: 0.025, kInduced: 0.045, luffAlpha: 0.02 } },
    crew: { lever: { tramp: 3.7, hike: 3.95, trapeze: 4.15 }, xRange: [-2.5, 1.0], cgBoatX: -0.4, cgBoatY: 1.25 },
    rudder: { x: -7.7, z: 3.94, tipY: -2.05, elevatorSpan: 1.5, elevatorChord: 0.27, elevatorRake: 0 },
    hydro: { waveHump: 0.02, waveHumpFr: 0.60, waveHumpW: 0.18, waveBase: 0.0, hullWetAreaPt: 9, refDraft: 0.25, buoyZeta: 0.5,
      platformCdA: 3.2, cd0: 0.0045, kInduced: 0.045, wingCL0: 0.22, autoEaseStartDeg: 5, autoEaseDispDeg: 9, twistCE: 0.6, yawRateMax: 0.25, turnHeelGain: 0.3 },
    foil: { cant: { mode: 'retract', yOffset: 2.4, upKt: 12, downKt: 9, travel: 1.5, bothDownT: 1.0 }, x: 1.55, glbPivots: true,
      rideCtl: { target: 1.3, kp: 0.12, kd: 0.08, ki: 0.05, kh: 0, max: 0.14, rake0: 2, heelT: 2, pitchT: 0.8 },
      main: [[[3.84, 0.6], [3.84, -0.98], [3.84, -2.55]], [[5.02, -2.55], [3.84, -2.55], [2.66, -2.55]]],
      chords: [[0.55, 0.52], [0.47, 0.47]], kinds: [['strut', 'strut'], ['wing', 'wing']],
      rudder: { x: -7.7, z: 3.94, yTop: 0.3, tipY: -2.05, chord: 0.37, elevSpan: 1.5, elevChord: 0.27 } },
  },
  // AC72 (34th America's Cup, 2013): box-rule wing cat, 22.0 m hulls (LWL) on 14.0 m beam (centres ±6.3), sailing weight
  // 5,900 kg + 11 crew (~990 kg), a 40 m / 260 m² three-element wing (Pivot_Mast + Mast_Flap_1–4) + ~90 m² jib. L boards
  // (build_ac72.py: case x −0.75, z ±6.02; 1.0 m chord shaft to a radiused elbow 4.5 m under the waterline, then a 2.9 m
  // arm inboard rising 8°, chord 0.96 → 0.44) on manual hydraulic rake (the ride controller stands in for the crew's rake
  // trim); transom-hung T rudders 3.05 m deep, 1.9 m elevators. Physics frame: glb waterline 0.42 m above the keel line.
  // Inertia, waterplane and areas scaled from the AC50 by mass and length². Sources: AC72 Class Rule (sailing weight,
  // dimensions), Wikipedia, GGYC / America's Cup press (260 m² wing, 40 m), boats.com.
  ac72: {
    id: 'ac72', name: 'AC72', short: 'AC72', sub: '2013 Cup wing cat', mode: 'active-foil',
    mass: { total: 6900, crew: 990, Ipitch: 260000, Iroll: 210000 },
    hull: { count: 2, length: 22.0, halfLength: 11.0, centreZ: 6.3, beamOverall: 14.0, depth: 2.06, deckY: 2.06, tramY: 2.1, glbWaterlineY: 0.42,
      rockerBow: 0.7, rockerStern: 0.15, waterplaneStiffness: 356000, springPointsX: [7.6, 0.0, -7.9] },
    rig: { type: 'wing', trim: 'awa', mainArea: 260, jibArea: 90, mainCE: [-1.0, 19.5, 0], jibCE: [6.8, 13.0, 0], mastX: 0.7, mastTopY: 40.3, ceAftX: 0,
      sailPolar: { clMax: 1.75, alphaPeak: 0.28, cd0: 0.025, kInduced: 0.045, luffAlpha: 0.02 } },
    crew: { lever: { tramp: 5.9, hike: 6.3, trapeze: 6.5 }, xRange: [-4.0, 1.5], cgBoatX: -0.6, cgBoatY: 1.8 },
    rudder: { x: -11.3, z: 6.3, tipY: -2.63, elevatorSpan: 1.9, elevatorChord: 0.3, elevatorRake: 0 },
    hydro: { waveHump: 0.02, waveHumpFr: 0.60, waveHumpW: 0.18, waveBase: 0.0, hullWetAreaPt: 14, refDraft: 0.35, buoyZeta: 0.5,
      platformCdA: 6.0, cd0: 0.0045, kInduced: 0.045, wingCL0: 0.22, autoEaseStartDeg: 5, autoEaseDispDeg: 9, twistCE: 0.6, yawRateMax: 0.2, turnHeelGain: 0.3 },
    foil: { cant: { mode: 'retract', yOffset: 3.5, upKt: 12, downKt: 9, travel: 2.0, bothDownT: 1.5 }, x: -0.75, glbPivots: true,
      rideCtl: { target: 1.6, kp: 0.10, kd: 0.08, ki: 0.04, kh: 0, max: 0.14, rake0: 2, heelT: 2, pitchT: 0.8 },
      main: [[[6.02, 1.0], [6.07, -1.54], [6.12, -4.08]], [[6.12, -4.08], [4.69, -3.88], [3.25, -3.68]]],
      chords: [[1.0, 0.98], [0.82, 0.58]], kinds: [['strut', 'strut'], ['wing', 'wing']],
      rudder: { x: -11.3, z: 6.3, yTop: 0.4, tipY: -2.63, chord: 0.37, elevSpan: 1.9, elevChord: 0.3 } },
  },
  // Nacra 17 (MkII, foiling): Olympic mixed foiling cat (Morrelli & Melvin). 141 kg platform + ~130 kg mixed crew on
  // twin trapezes; 14.65 m² main + 4.0 m² jib (no gennaker in the sim); 5.25 m hulls on 2.59 m beam (centres ±1.115).
  // Curved boards at x −0.62: straight down out of the case, then a 0.75 m arc sweeping ~86° inboard to tips 0.86 m apart
  // at 1.05 m draft (class setup figures, model nacra-17), so like the Hobie's J they shed lift as she climbs. T-foil
  // rudders at x −2.685. Passive foiling: the crew flies her on board rake (Auto rake) and elevator trim. Inertia scaled
  // from the Hobie 16 (mass × length², mass × hull spacing²). Sources: Wikipedia, World Sailing, nacra17.org, boat-specs.com.
  nacra17: {
    id: 'nacra17', name: 'Nacra 17', short: 'N17', sub: 'Foiling Olympic cat', mode: 'foil',
    mass: { total: 271, crew: 130, Ipitch: 760, Iroll: 446 },
    hull: { count: 2, length: 5.25, halfLength: 2.625, centreZ: 1.115, beamOverall: 2.59, depth: 0.53, deckY: 0.53, tramY: 0.62,
      rockerBow: 0.15, rockerStern: 0.12, waterplaneStiffness: 29000, springPointsX: [1.7, 0.0, -1.7], crossbarX: [0.03, -2.1] },
    rig: { type: 'soft', mainArea: 14.65, jibArea: 4.0, mainCE: [-0.85, 3.95, 0], jibCE: [1.4, 2.9, 0], mastX: 0.03, mastBaseY: 0.60, mastTopY: 9.2, ceAftX: 0 },
    crew: { lever: { tramp: 0.8, hike: 1.4, trapeze: 2.1 }, xRange: [-1.6, 0.3], cgBoatX: -0.6, cgBoatY: 0.75 },
    rudder: { x: -2.685, z: 1.115, tipY: -0.85, elevatorSpan: 0.80, elevatorChord: 0.10, elevatorRake: -3.5 * Math.PI / 180 },   // T-foil trimmed nose-up: steady flight (at −0.5° she phugoids 0.1–0.7 m)
    hydro: { hullWetAreaPt: 0.6, platformCdA: 1.3, autoEaseStartDeg: 8.5, yawRateMax: 0.4, turnHeelGain: 0.3 },
    foil: { x: -0.62,
      main: [[[1.132, 0.41], [1.132, -0.15], [1.109, -0.335], [1.040, -0.510], [0.930, -0.662], [0.787, -0.781], [0.618, -0.862], [0.434, -0.898]]],
      chords: [[0.15, 0.21, 0.21, 0.21, 0.21, 0.21, 0.21]], kinds: [['strut', 'wing', 'wing', 'wing', 'wing', 'wing', 'wing']],
      rudder: { x: -2.685, z: 1.115, yTop: 0.32, tipY: -0.85, chord: 0.18, elevSpan: 0.80, elevChord: 0.10 } },
  },
  // Corsair F27 (Farrier 1985, the folding trimaran): 8.25 m (8.0 m LWL), 5.82 m beam (floats ±2.655), 1,180 kg light +
  // 2–3 crew, fractional rig on a rotating 11 m spar: 24.45 m² main + 17.18 m² jib. Sails on the main hull and the leeward
  // float; the floats' keel sits 0.33 m above the main hull's (build_corsair-f27.py AMA / MAIN keel lines). Centreboard to
  // 1.5 m (x 1.12), kick-up transom rudder with a 1.35 m blade. Glb waterline 0.36 m above the keel. Inertia from her mass
  // and size. Sources: boat-specs.com (1,180 kg, 24.45 / 17.18 m², 12.5 m masthead), Sailing Magazine (Perry review),
  // multihulls-world, Farrier Marine.
  corsairF27: {
    id: 'corsairF27', name: 'Corsair F27', short: 'F27', sub: 'Folding trimaran', mode: 'displacement',
    mass: { total: 1400, crew: 225, Ipitch: 3800, Iroll: 3200 },
    hull: { count: 1, length: 8.0, halfLength: 4.0, centreZ: 0, beamOverall: 5.82, depth: 1.1, deckY: 1.1, tramY: 1.0, glbWaterlineY: 0.36,
      rockerBow: 0.3, rockerStern: 0.1, waterplaneStiffness: 76000, springPointsX: [2.6, 0.0, -2.8],
      springPointsZ: [-2.655, 0, 2.655], springPointsY: [0.33, 0, 0.33], springWeightsZ: [0.25, 0.5, 0.25] },
    rig: { type: 'soft', mainArea: 24.45, jibArea: 17.18, mainCE: [0.3, 5.6, 0], jibCE: [2.9, 4.3, 0], mastX: 1.62, mastBaseY: 1.74, mastTopY: 12.74, ceAftX: 0 },
    crew: { lever: { tramp: 1.0, hike: 2.0, trapeze: 2.5 }, xRange: [-3.0, 0.5], cgBoatX: -0.3, cgBoatY: 0.6,   // sitting out on the windward net
      autoHike: { upwindDeg: 10, reachDeg: 6, rate: 0.2, min: 0.2 } },
    rudder: { x: -4.15, z: 0, tipY: -0.46, elevatorSpan: 0, elevatorChord: 0.1, elevatorRake: 0 },
    hydro: { hullWetAreaPt: 1.0, platformCdA: 1.8, autoEaseStartDeg: 10, yawRateMax: 0.4, turnHeelGain: 0.3 },   // slender hulls: the cats' wave drag
    foil: { centre: true, x: 1.12, main: [[[0, 0.4], [0, -1.14]]], chords: [[0.34]], kinds: [['strut']],
      rudder: { x: -4.15, z: 0, yTop: 0.6, tipY: -0.46, chord: 0.28, elevSpan: 0, elevChord: 0 } },
  },
  // Gitana 17 (Maxi Edmond de Rothschild, Verdier 2017): the first Ultim trimaran designed to fly offshore. 32 m, 23 m
  // beam (floats ±10.35), 15.5 t, 35 m wing mast, 450 m² upwind (≈280 main + 170 J). L foils in the floats (build_gitana-17.py:
  // case x 2.9, z ±10.1, 0.90 m chord, a 0.55 m radius elbow 2.4 m under the waterline, then 2.45 m inboard at 4° dihedral,
  // chord 0.85 → 0.52), the windward one raised; central daggerboard to 4.6 m with a 2.6 m skate wing (half-struts per side,
  // fixedLines: they stay down); T rudders on the floats (x −14.5, 2.7 m blades, 1.7 m elevators; the centre-hull rudder is
  // not modelled). Glb waterline 0.78 m above the main hull's keel; the floats' buoyancy points sit at the same keel line,
  // so at rest they carry part of her (a trimaran's floats only just touch). Crew of six in the central cockpit, no
  // hiking. Inertia from the AC72 by mass × length² / hull spacing². Sources: Guillaume Verdier (15.5 t, 450 / 650 m²,
  // appendages), Gitana Team, Yachting World / Scuttlebutt (50.7 kt top speed).
  gitana17: {
    id: 'gitana17', name: 'Gitana 17 (Ultim)', short: 'G17', sub: 'Flying offshore trimaran', mode: 'active-foil',
    mass: { total: 16000, crew: 500, Ipitch: 1.28e6, Iroll: 1.32e6 },
    hull: { count: 1, length: 32.0, halfLength: 16.0, centreZ: 0, beamOverall: 22.8, depth: 3.2, deckY: 3.2, tramY: 3.3, glbWaterlineY: 0.78,
      rockerBow: 1.6, rockerStern: 0.3, waterplaneStiffness: 4.0e5, springPointsX: [10.0, 0.0, -11.0],
      springPointsZ: [-10.35, 0, 10.35], springPointsY: [0.5, 0, 0.5], springWeightsZ: [0.25, 0.5, 0.25] },
    rig: { type: 'double-wing', trim: 'awa', mainArea: 280, jibArea: 170, mainCE: [-0.3, 15.5, 0], jibCE: [9.5, 12.0, 0], mastX: 4.2, mastBaseY: 3.52, mastTopY: 38.5, ceAftX: 0,
      sailPolar: { clMax: 1.5, alphaPeak: 0.28, cd0: 0.04, kInduced: 0.05, luffAlpha: 0.03 } },   // wing mast + main: a draggier AC75 polar
    crew: { lever: { tramp: 0.5, hike: 1.0, trapeze: 1.0 }, xRange: [-4.0, 1.0], cgBoatX: -0.5, cgBoatY: 2.5 },
    rudder: { x: -14.5, z: 10.35, tipY: -1.65, elevatorSpan: 1.7, elevatorChord: 0.3, elevatorRake: 0 },
    hydro: { waveHump: 0.03, waveHumpFr: 0.55, waveHumpW: 0.18, waveBase: 0.0, hullWetAreaPt: 8, refDraft: 0.5, buoyZeta: 0.5,
      platformCdA: 10, cd0: 0.006, kInduced: 0.045, wingCL0: 0.22, autoEaseStartDeg: 6, autoEaseDispDeg: 12, twistCE: 0.6, yawRateMax: 0.1, turnHeelGain: 0.3, hullCf: 0.003 },
    foil: { cant: { mode: 'retract', yOffset: 2.5, upKt: 14, downKt: 10, travel: 4.0, bothDownT: 3.0, fixedLines: [2] }, x: 2.9,
      rideCtl: { target: 1.8, kp: 0.08, kd: 0.08, ki: 0.03, kh: 0, max: 0.12, rake0: 2, heelT: 2, pitchT: 0.8 },
      main: [[[10.1, 3.0], [10.1, 0.6], [10.1, -1.07], [9.94, -1.46], [9.55, -1.62]], [[9.55, -1.62], [8.33, -1.53], [7.1, -1.45]],
        [[0.02, 0.6], [0.02, -3.72], [1.3, -3.84]]],
      chords: [[0.9, 0.9, 0.88, 0.86], [0.77, 0.6], [0.5, 0.6]], kinds: [['strut', 'strut', 'strut', 'strut'], ['wing', 'wing'], ['strut', 'wing']],
      rudder: { x: -14.5, z: 10.35, yTop: 2.5, tipY: -1.65, chord: 0.3, elevSpan: 1.7, elevChord: 0.3 } },
  },
  // Persico 69F: one-design foiling monohull (Wilson-Marquinez 2017), 6.9 m, 2.1 m beam (3.58 m over the racks),
  // 380 kg all-up + three crew (~270 kg) sitting out on the racks; square-top main + jib, 39–40 m² upwind. Fixed V foils
  // (build_persico-69f.py FOIL_CTRL, the class drawing: out of the side deck and the bilge bearing, a V bottoming 1.06 m
  // below the waterline at 1.85 m out, the tip rising outboard to the surface; 0.22 m chord): both stay in, the leeward
  // one carrying most of her, with the crew's flap (the rake control) setting the ride. Centreline daggerboard to
  // 1.70 m draft (a half-chord strut per side), T rudder 1.18 m under the hull with a 1.13 m elevator. Glb waterline
  // 0.15 m above the keel line. Inertia from the 49er by mass × length² and the rack span². Sources: 69F class (380 kg,
  // 69 m² / 39 m² upwind, 1.70 m draft, crew of 3), Persico Marine, World Sailing 69F rules, Seahorse.
  persico69f: {
    id: 'persico69f', name: 'Persico 69F', short: '69F', sub: 'Foiling one-design mono', mode: 'foil',
    mass: { total: 650, crew: 270, Ipitch: 2600, Iroll: 700 },
    hull: { count: 1, length: 6.9, halfLength: 3.45, centreZ: 0, beamOverall: 2.1, depth: 0.72, deckY: 0.6, tramY: 0.65, glbWaterlineY: 0.15,
      rockerBow: 0.15, rockerStern: 0.04, waterplaneStiffness: 41000, springPointsX: [2.1, 0.0, -2.3],
      springPointsZ: [-0.74, 0, 0.74], springWeightsZ: [0.16, 0.68, 0.16] },
    rig: { type: 'soft', mainArea: 25.5, jibArea: 14.0, mainCE: [-0.6, 4.7, 0], jibCE: [1.7, 3.4, 0], mastX: 0.27, mastBaseY: 0.56, mastTopY: 11.55, ceAftX: 0 },
    crew: { lever: { tramp: 0.9, hike: 1.75, trapeze: 2.0 }, xRange: [-2.0, 0.3], cgBoatX: -0.5, cgBoatY: 0.75,   // trapeze = full hike out on the racks
      autoHike: { upwindDeg: 8, reachDeg: 4, rate: 0.25, min: 0 } },
    rudder: { x: -3.48, z: 0, tipY: -1.13, elevatorSpan: 1.13, elevatorChord: 0.13, elevatorRake: -2 * Math.PI / 180 },
    hydro: { hullWetAreaPt: 0.55, refDraft: 0.08, platformCdA: 1.8, autoEaseStartDeg: 9, yawRateMax: 0.5, turnHeelGain: 0.4 },
    foil: { x: -0.07,
      main: [[[0.52, 0.87], [0.70, 0.56], [0.93, 0.17], [1.20, -0.25], [1.43, -0.57], [1.60, -0.77], [1.85, -0.91], [2.11, -0.79], [2.40, -0.55], [2.72, -0.29]],
        [[0.02, 0.0], [0.02, -1.55]]],
      chords: [[0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.21, 0.19, 0.16], [0.11]],
      kinds: [['strut', 'strut', 'strut', 'wing', 'wing', 'wing', 'wing', 'wing', 'wing'], ['strut']],
      rudder: { x: -3.48, z: 0, yTop: 0.3, tipY: -1.13, chord: 0.2, elevSpan: 1.13, elevChord: 0.13 } },
  },
  // IMOCA 60 (foiling): single-handed ocean racer. ~8.5 t sailing, 300 m² upwind (≈170 main + 130 J2), 18.28 m LOA, 5.7 m
  // beam, 4.5 m draft, 27.3 m mast (model imoca, scripts/boat-pipeline/build_imoca.py). Class rule: one-design canting
  // keel, bulb 2.2–2.85 t, 38° cant max. The physics carries the bulb + fin (3 t) as the "crew" mass: its lever is the
  // keel cant (tramp ≈ centred, hike ≈ half, trapeze = 38°: 4.3 m × sin 38° ≈ 2.65 m) at the bulb's depth (tramY), and the
  // auto-hike works the canting ram toward ~15° of heel. The C/J side foils follow the build script's arc (exit z ±2.77,
  // 6.2 m long, lowest ~1 m under water, tip rising clear); the windward one retracts (AC50 'retract' mode). The keel fin
  // is a half-strut per side, the twin rudders hang off the transom. Planing scow hull. Physics origin = canoe-body bottom,
  // 0.40 m under the waterline (hull.glbWaterlineY). Sources: IMOCA class rules (imoca.org), Yachting World (Charal:
  // 7.4 t, 300 m² upwind), Mysailing (≈9 t sailing, ≈3 t bulb), Sailing Scuttlebutt (foils take ~half the weight at 22–25 kt).
  imoca: {
    id: 'imoca', name: 'IMOCA 60', short: 'IMOCA', sub: 'Foiling ocean racer', mode: 'foil',
    mass: { total: 8500, crew: 3000, Ipitch: 2.4e5, Iroll: 1.4e5 },
    hull: { count: 1, length: 17.6, halfLength: 8.8, centreZ: 0, beamOverall: 5.7, depth: 2.2, deckY: 2.2, tramY: -3.5, glbWaterlineY: 0.40,
      rockerBow: 1.08, rockerStern: 0.26, waterplaneStiffness: 4.3e5, springPointsX: [5.5, 0.0, -6.5],
      springPointsZ: [-2.0, 0, 2.0], springWeightsZ: [0.2, 0.6, 0.2] },
    rig: { type: 'soft', mainArea: 170, jibArea: 130, mainCE: [-4.1, 12.0, 0], jibCE: [2.4, 10.5, 0], mastX: -0.75, mastBaseY: 2.4, mastTopY: 29.6, ceAftX: 0 },
    crew: { lever: { tramp: 0.1, hike: 1.6, trapeze: 2.65 }, xRange: [-1.8, -1.4], cgBoatX: -1.0, cgBoatY: 2.0,
      autoHike: { upwindDeg: 15, reachDeg: 12, rate: 0.15, min: 0 } },   // = the canting ram
    rudder: { x: -9.3, z: 1.55, tipY: -1.6, elevatorSpan: 0, elevatorChord: 0.1, elevatorRake: 0 },
    hydro: { waveHump: 0.04, waveHumpFr: 0.42, waveHumpW: 0.12, waveBase: 0.010, hullWetAreaPt: 4.5, refDraft: 0.4, buoyZeta: 0.5,
      // drag at 20–30 kt: friction + spray + appendage interference (lift/drag ≈ 4, not the 6–7 of bare friction), so two-sail
      // reaching speeds land near the published polars; aero CdA covers hull, coachroof and rig at 35–40 kt apparent
      platformCdA: 12, autoEaseStartDeg: 22, autoEaseDispDeg: 22, yawRateMax: 0.15, turnHeelGain: 0.3, hullCf: 0.0055, cd0: 0.013,
      planing: { liftK: 1.4, frStart: 0.45, frFull: 0.85, xCP: -0.5, cl0: 0.05, clPitch: 0.6, pitchMax: 0.08, pitchBias: 0.5, trimEq: 0.04 } },
    foil: { cant: { mode: 'retract', yOffset: 2.0, upKt: 6, downKt: 4, travel: 4.0, bothDownT: 3.0 }, x: -0.1,
      main: [[[2.774, 1.113], [3.174, 0.272], [3.826, -0.381], [4.724, -0.559], [5.523, -0.144], [5.912, 0.487], [6.081, 1.211], [6.15, 1.829]],
        [[0.02, 0.0], [0.02, -4.1]]],
      chords: [[0.62, 0.62, 0.60, 0.55, 0.51, 0.45, 0.37], [0.40]], kinds: [['wing', 'wing', 'wing', 'wing', 'wing', 'wing', 'wing'], ['strut']],
      rudder: { x: -9.3, z: 1.55, yTop: 0.95, tipY: -1.6, chord: 0.45, elevSpan: 0, elevChord: 0 } },
  },
  // 49er: twin-trapeze Olympic skiff (Bethwaite 1996). 94 kg hull, ~125 kg rigged, 150–165 kg crew; 16.1 m² main + 5.1 m²
  // jib (no kite in the sim); 2.9 m over the wings, so the crew trapeze from ±1.45 m. Flat planing hull (ILCA planing model,
  // earlier and stronger), centreboard + one rudder. Model: assets/models/boats/49er (manifest geometry: mast x 0.60,
  // rudder x −2.50, board x 0.35, waterline 0.14 m above the keel line). Sources: Mackay Boats, 49er owner manual, Wikipedia.
  '49er': {
    id: '49er', name: '49er', short: '49er', sub: 'Twin-trapeze skiff', mode: 'displacement-planing',
    mass: { total: 280, crew: 155, Ipitch: 500, Iroll: 200 },
    hull: { count: 1, length: 4.6, halfLength: 2.3, centreZ: 0, beamOverall: 1.93, depth: 0.47, deckY: 0.47, tramY: 0.50,
      rockerBow: 0.18, rockerStern: 0.02, waterplaneStiffness: 25000, springPointsX: [1.4, 0.0, -1.6],
      springPointsZ: [-0.68, 0, 0.68], springWeightsZ: [0.16, 0.68, 0.16] },
    rig: { type: 'soft', mainArea: 16.1, jibArea: 5.1, mainCE: [-0.35, 3.7, 0], jibCE: [1.45, 2.6, 0], mastX: 0.60, mastBaseY: 0.47, mastTopY: 8.2, ceAftX: 0 },
    crew: { lever: { tramp: 1.0, hike: 1.45, trapeze: 2.2 }, xRange: [-1.6, 0.4], cgBoatX: -0.3, cgBoatY: 0.45,
      autoHike: { upwindDeg: 6, reachDeg: 3, rate: 0.25, min: 0 } },   // skiffs are sailed flat; the crew come in to the centreline at rest
    rudder: { x: -2.5, z: 0, tipY: -0.95, elevatorSpan: 0, elevatorChord: 0.1, elevatorRake: 0 },
    hydro: { waveHump: 0.045, waveHumpFr: 0.42, waveHumpW: 0.12, waveBase: 0.008, hullWetAreaPt: 0.36, refDraft: 0.08, buoyZeta: 0.5,
      platformCdA: 0.85, autoEaseStartDeg: 10, yawRateMax: 0.6, turnHeelGain: 0.5,
      planing: { liftK: 1.9, frStart: 0.40, frFull: 0.70, xCP: 0.1, cl0: 0.06, clPitch: 0.8, pitchMax: 0.14, pitchBias: 0.5, trimEq: 0.06 } },
    foil: { centre: true, x: 0.35, main: [[[0, 0.05], [0, -1.36]]], chords: [[0.30]], kinds: [['strut']],
      rudder: { x: -2.5, z: 0, yTop: 0.15, tipY: -0.95, chord: 0.22, elevSpan: 0, elevChord: 0 } },
  },
  // 18ft skiff: three-trapeze Sydney skiff. ~175 kg ready to sail, three ~85 kg crew trapezing off racks ~2.1 m out;
  // big No. 1 rig (~20 m² main + 9.3 m² jib upwind, no kite in the sim). The 5.49 m hull is what floats (the 9.25 m LOA is
  // mostly bowsprit). Model: assets/models/boats/18ft-skiff (mast x 0.30, rudder x −3.40, board x −0.25, waterline 0.13 m
  // above the keel line). Sources: Wikipedia 18ft Skiff, 18footer.org.
  skiff18: {
    id: 'skiff18', name: '18ft Skiff', short: '18ft', sub: 'Three-trapeze skiff', mode: 'displacement-planing',
    mass: { total: 430, crew: 255, Ipitch: 1000, Iroll: 600 },
    hull: { count: 1, length: 5.49, halfLength: 2.745, centreZ: 0, beamOverall: 1.86, depth: 0.58, deckY: 0.58, tramY: 0.62,   // Dec 7 reloft
      rockerBow: 0.20, rockerStern: 0.02, waterplaneStiffness: 40000, springPointsX: [1.7, 0.0, -1.9],
      springPointsZ: [-0.65, 0, 0.65], springWeightsZ: [0.16, 0.68, 0.16] },
    rig: { type: 'soft', mainArea: 20.0, jibArea: 9.3, mainCE: [-0.9, 4.4, 0], jibCE: [1.6, 3.2, 0], mastX: 0.30, mastBaseY: 0.60, mastTopY: 10.3, ceAftX: 0 },
    crew: { lever: { tramp: 1.3, hike: 2.0, trapeze: 2.9 }, xRange: [-2.0, 0.5], cgBoatX: -0.4, cgBoatY: 0.55,
      autoHike: { upwindDeg: 6, reachDeg: 3, rate: 0.25, min: 0 } },
    rudder: { x: -3.4, z: 0, tipY: -1.0, elevatorSpan: 0, elevatorChord: 0.1, elevatorRake: 0 },
    hydro: { waveHump: 0.045, waveHumpFr: 0.42, waveHumpW: 0.12, waveBase: 0.008, hullWetAreaPt: 0.5, refDraft: 0.09, buoyZeta: 0.5,
      platformCdA: 1.25, autoEaseStartDeg: 10, yawRateMax: 0.5, turnHeelGain: 0.5,
      planing: { liftK: 2.4, frStart: 0.40, frFull: 0.70, xCP: 0.1, cl0: 0.06, clPitch: 0.8, pitchMax: 0.14, pitchBias: 0.5, trimEq: 0.06 } },
    foil: { centre: true, x: -0.25, main: [[[0, 0.05], [0, -1.40]]], chords: [[0.32]], kinds: [['strut']],
      rudder: { x: -3.4, z: 0, yTop: 0.2, tipY: -1.0, chord: 0.24, elevSpan: 0, elevChord: 0 } },
  },
  // J-class (Rainbow JH2, Dykstra 2012): 40 m, 27.4 m waterline, 6.4 m beam, 4.62 m draft, ~170 t, ~910 m² upwind. A heavy
  // displacement keelboat: the physics frame's origin is the canoe-body bottom 1.30 m below the waterline (hull.glbWaterlineY:
  // the glb's own origin is the keel tip), and the CG sits below the hull's buoyancy points, so the lead keel rights her like
  // a pendulum at any heel. Long ballast keel as one low-AR lateral plane, rudder hung on its trailing edge (hinge
  // (−9.8, −0.55) → (−6.6, −4.62) in waterline coordinates), mast x 2.4, masthead 49.5 m, 20.5 m boom, forestay x 18.3
  // (scripts/boat-pipeline/build_j-class.py). ~25 crew on the rail. Sources: Dykstra / Holland Jachtbouw specs, J Class
  // Association (Rainbow 166.9 t, 911 m²), boats.com.
  jclass: {
    id: 'jclass', name: 'J-Class (Rainbow)', short: 'J', sub: '40 m keelboat', mode: 'displacement',
    mass: { total: 170000, crew: 2250, Ipitch: 1.5e7, Iroll: 4.7e6, Iyaw: 1.4e7 },
    hull: { count: 1, length: 27.4, halfLength: 13.7, centreZ: 0, beamOverall: 6.4, depth: 3.0, deckY: 2.8, tramY: 2.9, glbWaterlineY: 1.30,
      rockerBow: 1.3, rockerStern: 1.3, waterplaneStiffness: 1.76e6, springPointsX: [7.0, 0.0, -7.5],
      springPointsZ: [-2.24, 0, 2.24], springWeightsZ: [0.13, 0.74, 0.13] },
    // ceAftX < 0: lead. The sail plan's CE sits ahead of the keel's lateral centre (≈ 9 % of the waterline), as designers
    // place it, so the drive acting at a 20 m CE heeled to leeward leaves her a light weather helm instead of a locked rudder
    rig: { type: 'soft', mainArea: 590, jibArea: 330, mainCE: [-4.4, 19.8, 0], jibCE: [6.9, 17.2, 0], mastX: 2.4, mastBaseY: 2.8, mastTopY: 50.8, ceAftX: -2.5 },
    crew: { lever: { tramp: 2.9, hike: 2.9, trapeze: 2.9 }, xRange: [-4.0, 4.0], cgBoatX: -0.8, cgBoatY: -0.6 },
    rudder: { x: -8.2, z: 0, tipY: -3.3, elevatorSpan: 0, elevatorChord: 0.1, elevatorRake: 0 },
    hydro: { waveHump: 0.05, waveHumpFr: 0.52, waveHumpW: 0.14, waveBase: 0.004, hullWetAreaPt: 20, refDraft: 1.0, buoyZeta: 0.5,   // the keel carries her laterally (default hullLatK)
      platformCdA: 14, autoEaseStartDeg: 22, autoEaseDispDeg: 22, yawRateMax: 0.08, turnHeelGain: 0.3,
      strutSlope: 3.2,     // the keel and rudder lift with the canoe body as an end plate (keel AR ≈ 0.7 alone)
      hullCf: 0.0025, cd0: 0.006 },   // Reynolds ≈ 1e8: ITTC friction ≈ 0.002 + form, a third of the small-boat values
    foil: { centre: true, x: 0.5, main: [[[0, 0.0], [0, -3.2]]], chords: [[9.0]], kinds: [['strut']],   // x: the low-AR keel's centre of pressure, ahead of its centroid
      rudder: { x: -8.2, z: 0, yTop: 0.75, tipY: -3.3, chord: 1.6, elevSpan: 0, elevChord: 0 } },
  },
};
export const BOAT_CLASS_IDS = ['hobie', 'hobie16', 'corsairF27', 'nacra17', 'ilca', '49er', 'skiff18', 'persico69f', 'imoca', 'gitana17', 'ac75', 'ac40', 'ac50', 'f50', 'ac72', 'jclass'];
