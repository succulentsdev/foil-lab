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
};
export const BOAT_CLASS_IDS = ['hobie', 'hobie16', 'ilca', 'ac75', 'ac50'];
