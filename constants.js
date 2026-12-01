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
  Ipitch: 260,                         // kg·m² about CG
  Iroll: 140,                         // kg·m² about the centreline, boat alone; physics.js adds the crew's share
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
  elevatorSpan: 0.6, elevatorChord: 0.10,
  elevatorRake: -1 * Math.PI / 180,   // fixed elevator incidence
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
