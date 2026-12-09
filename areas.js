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
  hoodriver: { name: 'Columbia Gorge (Cascade Locks)', origin: { lat: 45.6760, lon: -121.8960 }, bearing: 60, dem: 'areas/hoodriver',
    bounds: { ax: -400, az: 0, bx: 400, bz: 0, r: 200 } },
};
const QS = typeof location !== 'undefined' ? `${location.search}${location.hash}` : '';
const id = (/[?&#]lake=(\w+)/.exec(QS) || [])[1];
export const AREA_ID = AREAS[id] ? id : 'cda';
export const AREA = AREAS[AREA_ID];
export const IS_CDA = !!AREA.cda;
