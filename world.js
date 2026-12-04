// world.js — shared world frame and scale for the Lake Coeur d'Alene scene (no three.js dependency).
//
// "Geo metres" = true-scale metres in the DEM frame used by assets/cda-*.png (scratchpad/dem/build.py):
//   origin lat 47.67251, lon -116.80418 (on the water just off the NIC beach), +y up, lake level 0,
//   +x = compass bearing 100° (ESE, along the north shore toward the resort), +z = bearing 190°.
// "World metres" = what the scene uses: geo metres × WORLD_SCALE, applied uniformly (x, y AND z) to the
// terrain, so every skyline angle seen from a scaled position is unchanged, while the shore is ~30 %
// closer and slides past ~1.4× faster at the same boat speed (the owner asked for the lake/course to be
// scaled down ~30 % for parallax and sense of speed). Man-made things (buildings, docks, boats) and trees
// keep their REAL size and are placed at scaled positions.
// The boat, waves and physics are always real scale.

import { AREA } from './areas.js';   // ?lake=: other areas use their own origin + bearing (CdA: 47.67251, -116.80418, 100°)

export const WORLD_SCALE = 0.7;
export const GEO_ORIGIN = { ...AREA.origin };
export const FRAME_BEARING = AREA.bearing;
const R = 6371000, B = FRAME_BEARING * Math.PI / 180;

// geo metres <-> lat/lon (exactly as dem/build.py)
export function geoToLatLon(x, z) {
  const east = x * Math.sin(B) + z * Math.sin(B + Math.PI / 2);
  const north = x * Math.cos(B) + z * Math.cos(B + Math.PI / 2);
  return { lat: GEO_ORIGIN.lat + (north / R) * 180 / Math.PI,
           lon: GEO_ORIGIN.lon + (east / (R * Math.cos(GEO_ORIGIN.lat * Math.PI / 180))) * 180 / Math.PI };
}
export function latLonToGeo(lat, lon) {
  const north = (lat - GEO_ORIGIN.lat) * Math.PI / 180 * R;
  const east = (lon - GEO_ORIGIN.lon) * Math.PI / 180 * R * Math.cos(GEO_ORIGIN.lat * Math.PI / 180);
  return { x: east * Math.sin(B) + north * Math.cos(B), z: east * Math.sin(B + Math.PI / 2) + north * Math.cos(B + Math.PI / 2) };
}
// world metres <-> geo metres
export const geoToWorld = (x, z) => ({ x: x * WORLD_SCALE, z: z * WORLD_SCALE });
export const worldToGeo = (x, z) => ({ x: x / WORLD_SCALE, z: z / WORLD_SCALE });
export function latLonToWorld(lat, lon) { const g = latLonToGeo(lat, lon); return geoToWorld(g.x, g.z); }

// World bearing helpers: compass bearing (deg) -> world (x, z) unit vector, and back.
export function bearingToDir(deg) { const a = (deg - FRAME_BEARING) * Math.PI / 180; return { x: Math.cos(a), z: Math.sin(a) }; }
export function dirToBearing(x, z) { return ((Math.atan2(z, x) * 180 / Math.PI + FRAME_BEARING) % 360 + 360) % 360; }
