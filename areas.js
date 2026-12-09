// areas.js — sailing areas, picked by ?lake=<id> (page reload). Lake Coeur d'Alene is the default and keeps
// every hand-built extra (lidar trees, baked shore/ortho, landmarks, NIC → Resort course, town lights).
// Other areas: DEM only (tools/bake_area_dem.py → assets/areas/<id>-near|mid|far.png), procedural forest,
// boat starts at the origin (open water). origin = frame origin on the water; bearing = compass bearing of +x.
// bounds = terrain's default capsule (world m) when there is no course; it must be open water.
export const AREAS = {
  cda: { name: "Lake Coeur d'Alene", origin: { lat: 47.67251, lon: -116.80418 }, bearing: 100, dem: 'cda', cda: true, lab: { x: 361, z: -130 } },
  tahoe: { name: 'Lake Tahoe (Tahoe City)', origin: { lat: 39.17, lon: -120.12 }, bearing: 100, dem: 'areas/tahoe',
    bounds: { ax: -400, az: 0, bx: 400, bz: 0, r: 250 } },
  sfbay: { name: 'SF Bay (Berkeley Circle)', origin: { lat: 37.86, lon: -122.345 }, bearing: 100, dem: 'areas/sfbay',
    bounds: { ax: -400, az: 0, bx: 400, bz: 0, r: 250 } },
  garda: { name: 'Lake Garda (Riva / Torbole)', origin: { lat: 45.845, lon: 10.855 }, bearing: 200, dem: 'areas/garda',
    bounds: { ax: -400, az: 0, bx: 400, bz: 0, r: 250 } },
  hoodriver: { name: 'Columbia Gorge (Hood River)', origin: { lat: 45.719, lon: -121.5 }, bearing: 90, dem: 'areas/hoodriver',
    bounds: { ax: -400, az: 0, bx: 400, bz: 0, r: 200 } },
  // Race to Alaska: the 750-mile course compressed into one channel (tools/bake_area_dem.py r2ak; keep the gates in
  // sync). race.gates: geo m, +x north / +z east, in order; r2ak.js times the run. bounds spans the whole course, so
  // the scenery never slides (only the shore guard).
  r2ak: { name: 'Race to Alaska (Port Townsend → Ketchikan)', origin: { lat: 50.1367, lon: -125.3533 }, bearing: 0, dem: 'areas/r2ak',
    bounds: { ax: -1470, az: 1330, bx: 1575, bz: -1575, r: 1500 },
    race: { gates: [
      { x: -2100, z: 1900, name: 'Port Townsend', kind: 'start' },
      { x: -900, z: 300, name: 'Victoria', kind: 'stage' },
      { x: 700, z: -500, name: 'Seymour Narrows', kind: 'waypoint' },
      { x: 1300, z: -2100, name: 'Bella Bella', kind: 'waypoint' },
      { x: 2250, z: -2250, name: 'Ketchikan', kind: 'finish' },
    ] } },
};
const QS = typeof location !== 'undefined' ? `${location.search}${location.hash}` : '';
const id = (/[?&#]lake=(\w+)/.exec(QS) || [])[1];
export const AREA_ID = AREAS[id] ? id : 'cda';
export const AREA = AREAS[AREA_ID];
export const IS_CDA = !!AREA.cda;
