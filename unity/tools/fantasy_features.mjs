// fantasy_features.mjs — the fx feature -> bit table shared by extract_fantasy.mjs and extract_fantasy_glsl.mjs (bit i = FantasyFeatures.Names[i])
export const FEATURES = ['BARK', 'MOSS', 'VEINS', 'PULSE', 'IRID', 'ICE', 'WINDOWS', 'LEAF', 'GRAD', 'GLOW', 'BEAM', 'RADIAL', 'METAL', 'SWAY', 'STRATA', 'CORAL', 'SPECKLE', 'WET',
  'FROND', 'STRAND', 'RIPPLE', 'POOL', 'SALT', 'FAR', 'DETAIL', 'SOFTBANDS', 'ADDITIVE'];
export const maskOf = (defines) => Object.keys(defines || {}).reduce((m, k) => { const i = FEATURES.indexOf(k); return i < 0 ? m : m | (1 << i); }, 0);
