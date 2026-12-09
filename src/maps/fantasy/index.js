// index.js — the fantasy map registry. Each entry loads its map module on demand (dynamic import), so the
// normal sim pays nothing until a fantasy map is picked.
//
// A map module's default export is a MapDefinition:
//   id, name, tagline, category: 'fantasy' | 'psychedelic' ('voyage': the Dreaming River entry, run by runtime.js)
//   tile        world repeat in metres (the map's content wraps round the boat every `tile` m in x and z)
//   spawn       { x, z } start point in tile coordinates (open water)
//   atmosphere  { sky: { zenith, mid, horizon, below, sunColor, sunSize°, glow, glowPower, halo, stars,
//                        nebula: { a, b, c, amount, scale, spin, band, axis }, aurora: { a, b, amount, scale, speed, height },
//                        clouds: { lit, dark, amount, scale, speed, top } },
//                 fog: { color, density, height, sunGlow }, sun: { dir:[x,y,z], color, intensity },
//                 hemi: { sky, ground, intensity }, exposure, bloom: { strength, threshold, radius }, shafts: { color, gain } | false }
//   waterUniforms { deep, shallow, foam, reflectivity, fresnelPower, r0 (base reflectance), clarity, chop, mirror (planar, 0..1), specPower, salt (crust ridges),
//                 waveHeight (waves.js amplitude scale, 0..4), foamAmount, cloud (0..1 cloud sea), dapple, iridescence,
//                 glow: { a, b, c, bio, magma, caustics, rings, lanes }, lanes: { dir, spacing, width, speed }, ring: { x, z, wavelength, speed } }
//   particles   { count, color, color2, size, shape: dot|spark|flake|petal|streak, box: [halfX, halfY, halfZ], y: [lo, hi], rise, brightness, additive }
//   trail       { mode: foam|glow|rainbow|gold, color, color2, width, life, brightness }
//   windField(x, z, t) → { speed (× the wind slider), direction (rad, world angle the wind blows TOWARD; the
//                 slider's wind blows toward −z = −π/2), turbulence 0..1, updraft (m/s), drag 0..1 (hull drag when not flying) }
//                 x, z arrive in tile coordinates (−tile/2 … tile/2)
//   distanceToShore(x, z)  optional: metres to the nearest wall the shore keeper should steer clear of (tile coordinates)
//   buildScene(group, kit) → { update(dt, time, boatPos), dispose() }   group: the map's tile (THREE.Group); kit: core.js createKit
const ALL = [
  // the Dreaming River: every map below on one endless river (voyage.js; runtime.js runs it, not a MapDefinition)
  { id: 'dreaming-river', name: 'The Dreaming River', category: 'voyage', voyage: true, img: 'fantasy-cover', load: () => import('./voyage.js') },
  { id: 'bioluminescent-trench', name: 'Bioluminescent Night Trench', category: 'fantasy', load: () => import('./bioluminescent-trench.js') },
  { id: 'sunken-megacity', name: 'Sunken Megacity', category: 'fantasy', load: () => import('./sunken-megacity.js') },
  { id: 'cloud-sea', name: 'Cloud Sea / Sky Islands', category: 'fantasy', load: () => import('./cloud-sea.js') },
  { id: 'volcanic-caldera', name: 'Volcanic Caldera', category: 'fantasy', load: () => import('./volcanic-caldera.js') },
  { id: 'antarctic-labyrinth', name: 'Antarctic Iceberg Labyrinth', category: 'fantasy', load: () => import('./antarctic-labyrinth.js') },
  { id: 'flooded-canopy', name: 'The Flooded Canopy', category: 'psychedelic', load: () => import('./flooded-canopy.js') },
  { id: 'prismatic-salt-flats', name: 'The Prismatic Salt Flats', category: 'psychedelic', load: () => import('./prismatic-salt-flats.js') },
  { id: 'astral-coral-reverie', name: 'The Astral Coral Reverie', category: 'psychedelic', load: () => import('./astral-coral-reverie.js') },
  { id: 'clockwork-lotus', name: 'The Clockwork Lotus Sanctuary', category: 'psychedelic', load: () => import('./clockwork-lotus.js') },
  { id: 'chromatic-mirage', name: 'The Chromatic Mirage Canyon', category: 'psychedelic', load: () => import('./chromatic-mirage.js') },
];
// soon: listed for later, kept out of the picker and the [ / ] keys until its file lands
export const FANTASY_MAPS = ALL.filter((m) => !m.soon);
export const FANTASY_IDS = FANTASY_MAPS.map((m) => m.id);
export const fantasyEntry = (id) => FANTASY_MAPS.find((m) => m.id === id) || null;
// ?map=<id> starts the page in a fantasy map
export function fantasyFromURL(win = typeof window !== 'undefined' ? window : null) {
  const qs = win && win.location ? `${win.location.search}${win.location.hash}` : '';
  const id = (/[?&#]map=([\w-]+)/.exec(qs) || [])[1];
  return id && fantasyEntry(id) ? id : null;
}
