// boat.js — Hobie 14 Turbo (foiling conversion) model for the Foil Lab.
// Boat-local frame: +x bow, +y up, +z starboard; origin = keel line, midships, centreline.
// export createBoat(opts?) -> { group, setFoil(id), update(S), anchors, setSunDir(v), setDaylight(0..1), sailStats(),
//   sailMaterials, refractive /*hull, foil/strut and rudder meshes*/ }   opts: { merge: true, trimShadows: true }
import * as THREE from 'three';
import { HULL, RIG, CREW, RUDDER, COLORS, KT } from './constants.js';
import { LOOK } from './look.js';
import { FOILS, FOIL_TYPES, RUDDER_FOIL, MOUNT_Z } from './foils.js';
import { bearingToDir } from './world.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createClassBoats } from './classBoats.js';

const PI = Math.PI, TAU = PI * 2, HALF_PI = PI / 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const smooth01 = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const VA = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const UP = V(0, 1, 0);

// ---------------------------------------------------------------- shared helpers
const _rv = V();
const ROD_GEO = {};
function rodGeo(radial, closed) {
  const k = radial + (closed ? 'c' : 'o');
  if (!ROD_GEO[k]) {
    const g = new THREE.CylinderGeometry(1, 1, 1, radial, 1, !closed);
    g.translate(0, 0.5, 0);
    ROD_GEO[k] = g;
  }
  return ROD_GEO[k];
}
function makeRod(mat, radial = 6, closed = false) {
  const m = new THREE.Mesh(rodGeo(radial, closed), mat);
  m.matrixAutoUpdate = true;
  m.userData.rod = true;           // setRod puts the rod radius in scale.x
  return m;
}
// Place a unit rod (y from 0..1) between a and b with radius r.
function setRod(mesh, a, b, r) {
  _rv.subVectors(b, a);
  const len = _rv.length();
  if (!(len > 1e-5)) { mesh.visible = false; return; }
  mesh.visible = true;
  mesh.position.copy(a);
  _rv.multiplyScalar(1 / len);
  mesh.quaternion.setFromUnitVectors(UP, _rv);
  mesh.scale.set(r, len, r);
}

// Flip triangle winding if the closed-ish mesh has negative signed volume.
function orientOutward(geo) {
  const p = geo.attributes.position.array, idx = geo.index.array;
  let vol = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
         - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
         + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  if (vol < 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    geo.index.needsUpdate = true;
  }
  return geo;
}

// Area-weighted vertex normals written straight into the existing normal array (same maths as
// BufferGeometry.computeVertexNormals, no allocation). First call creates the attribute.
function normalsInPlace(geo) {
  const pos = geo.attributes.position, nAttr = geo.attributes.normal;
  if (!nAttr || nAttr.count !== pos.count || !geo.index) { geo.computeVertexNormals(); return; }
  const p = pos.array, n = nAttr.array, idx = geo.index.array;
  n.fill(0);
  for (let i = 0, L = idx.length; i < L; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const bx = p[b], by = p[b + 1], bz = p[b + 2];
    const cbx = p[c] - bx, cby = p[c + 1] - by, cbz = p[c + 2] - bz;
    const abx = p[a] - bx, aby = p[a + 1] - by, abz = p[a + 2] - bz;
    const nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
    n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
    n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
    n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
  }
  for (let i = 0, L = n.length; i < L; i += 3) {
    const l = Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  nAttr.needsUpdate = true;
}
// frustumCulled = false meshes: the bounds are never used for culling; compute once (raycasts etc.)
function boundsOnce(geo) { if (!geo.boundingSphere) geo.computeBoundingSphere(); }

// NACA 00xx half thickness (closed trailing edge)
function nacaT(xc, t) {
  return 5 * t * (0.2969 * Math.sqrt(xc) - 0.1260 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1036 * xc * xc * xc * xc);
}
function nacaProfile(nHalf, t) { // [[xc, y]] LE -> upper -> TE -> lower -> (LE excluded)
  const out = [];
  for (let i = 0; i <= nHalf; i++) { const xc = (1 - Math.cos(PI * i / nHalf)) / 2; out.push([xc, Math.max(0, nacaT(xc, t))]); }
  for (let i = nHalf - 1; i >= 1; i--) { const xc = (1 - Math.cos(PI * i / nHalf)) / 2; out.push([xc, -Math.max(0, nacaT(xc, t))]); }
  return out;
}

// Sweep a foil section along a polyline (points in the y–z plane mostly). chords: per point.
// opts: t (thickness ratio), le (fraction of chord ahead of the polyline), rake (rad, LE up),
//       tipStart/tipEnd (rounded tip cap, else flat cap), nHalf.
function sweepFoil(pts, chords, opts = {}) {
  const t = opts.t ?? 0.12, le = opts.le ?? 0.35, rake = opts.rake ?? 0;
  const prof = nacaProfile(opts.nHalf ?? 11, t);
  const K = prof.length, N = pts.length;
  const pos = [], idx = [];
  const tang = [], X = [], T = [], mit = [];
  const d0 = V(), d1 = V(), tmp = V();
  const xDir = V(Math.cos(rake), Math.sin(rake), 0);
  for (let i = 0; i < N; i++) {
    const ti = V();
    if (i > 0) d0.subVectors(pts[i], pts[i - 1]).normalize();
    if (i < N - 1) d1.subVectors(pts[i + 1], pts[i]).normalize();
    if (i === 0) ti.copy(d1);
    else if (i === N - 1) ti.copy(d0);
    else ti.addVectors(d0, d1).normalize();
    let m = 1;
    if (i > 0 && i < N - 1) m = 1 / Math.max(0.55, d0.dot(ti));
    const xi = xDir.clone().addScaledVector(ti, -xDir.dot(ti)).normalize();
    const Ti = V().crossVectors(ti, xi).normalize();
    tang.push(ti); X.push(xi); T.push(Ti); mit.push(m);
  }
  const ring = (P, x, Tn, c, thick, out) => {
    for (let k = 0; k < K; k++) {
      const [xc, yt] = prof[k];
      tmp.copy(P).addScaledVector(x, (le - xc) * c).addScaledVector(Tn, yt * c * thick);
      out.push(tmp.x, tmp.y, tmp.z);
    }
  };
  for (let i = 0; i < N; i++) ring(pts[i], X[i], T[i], chords[i], mit[i], pos);
  for (let i = 0; i < N - 1; i++) {
    for (let k = 0; k < K; k++) {
      const a = i * K + k, b = i * K + (k + 1) % K, c = (i + 1) * K + (k + 1) % K, d = (i + 1) * K + k;
      idx.push(a, b, c, a, c, d);
    }
  }
  const cap = (end) => {
    const i = end ? N - 1 : 0, dir = tang[i].clone().multiplyScalar(end ? 1 : -1);
    const rounded = end ? opts.tipEnd : opts.tipStart;
    let base = i * K;
    if (rounded) {
      const c = chords[i];
      const P2 = pts[i].clone().addScaledVector(dir, 0.35 * t * c);
      const start = pos.length / 3;
      // shift so the shrunken ring stays centred on the chord's thickest point
      const P2c = P2.clone().addScaledVector(X[i], (le - 0.3) * c * 0.06);
      ring(P2c, X[i], T[i], c * 0.94, 0.45, pos);
      for (let k = 0; k < K; k++) {
        const a = base + k, b = base + (k + 1) % K, cc = start + (k + 1) % K, d = start + k;
        if (end) idx.push(a, b, cc, a, cc, d); else idx.push(a, d, cc, a, cc, b);
      }
      base = start;
    }
    const ctr = pts[i].clone().addScaledVector(dir, rounded ? 0.5 * t * chords[i] : 0)
      .addScaledVector(X[i], (le - 0.3) * chords[i]);
    const ci = pos.length / 3;
    pos.push(ctr.x, ctr.y, ctr.z);
    for (let k = 0; k < K; k++) {
      const a = base + k, b = base + (k + 1) % K;
      if (end) idx.push(a, b, ci); else idx.push(a, ci, b);
    }
  };
  cap(false); cap(true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  orientOutward(g);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- hull shape
const HL = HULL.halfLength;
function hullSection(u) {
  const ub = Math.max(0, u), us = Math.max(0, -u);
  const fore = Math.max(0, (u - 0.86) / 0.14);
  const yk = HULL.rockerBow * ub * ub + HULL.rockerStern * us * us + 0.10 * fore * fore * fore;
  const ys = HULL.depth + (HULL.sheerBow - HULL.depth) * ub * ub + (HULL.sheerStern - HULL.depth) * us * us;
  const ym = yk + 0.58 * (ys - yk);
  let w;
  if (u >= 0) w = HULL.maxHalfWidth * Math.pow(Math.max(0, 1 - Math.pow(ub, 1.9)), 0.85) + 0.005;
  else w = HULL.maxHalfWidth * Math.sqrt(1 - 0.78 * us * us);
  const vee = 0.12 + 0.65 * Math.pow(ub, 1.6);
  return { yk, ys, ym, w, vee };
}
// beta in [0, 2π): 0 = deck centre, π/2 = outboard max beam, π = keel, 3π/2 = inboard.
// returns [dz (positive outboard), y]
// Asymmetric H14 section: a full, rounded outboard side and a nearly flat, upright inboard side
// (the hull shape itself resists leeway; there are no daggerboards on a stock H14).
function hullRing(sec, beta) {
  let b = beta, inb = false;
  if (b > PI) { b = TAU - b; inb = true; }
  let z, y;
  if (!inb) {
    const w = sec.w * HULL.outboardK;
    if (b <= HALF_PI) {
      const c = Math.max(0, Math.cos(b)), s = Math.max(0, Math.sin(b));
      z = w * Math.pow(s, 2 / 2.6);
      y = sec.ym + (sec.ys - sec.ym) * Math.pow(c, 2 / 2.6);
    } else {
      const g = b - HALF_PI, c = Math.max(0, Math.cos(g)), s = Math.max(0, Math.sin(g));
      const ze = w * Math.pow(c, 2 / 2.2), ye = sec.ym - (sec.ym - sec.yk) * Math.pow(s, 2 / 2.2);
      const lin = g / HALF_PI;
      z = lerp(ze, w * (1 - lin), sec.vee);
      y = lerp(ye, sec.ym - (sec.ym - sec.yk) * lin, sec.vee);
    }
  } else {
    const w = sec.w * HULL.inboardK;
    if (b <= HALF_PI) {          // deck edge rolling into a flat, upright wall
      const c = Math.max(0, Math.cos(b)), s = Math.max(0, Math.sin(b));
      z = w * Math.pow(s, 0.3);
      y = sec.ym + (sec.ys - sec.ym) * Math.pow(c, 0.55);
    } else {                     // wall carries on down, then a firm turn into the keel
      const g = b - HALF_PI, c = Math.max(0, Math.cos(g)), s = Math.max(0, Math.sin(g));
      const ze = w * Math.pow(c, 0.28), ye = sec.ym - (sec.ym - sec.yk) * Math.pow(s, 1.4);
      const lin = g / HALF_PI;
      z = lerp(ze, w * (1 - lin), sec.vee * 0.6);
      y = lerp(ye, sec.ym - (sec.ym - sec.yk) * lin, sec.vee * 0.6);
    }
    z = -z;
  }
  return [z, y];
}
function deckY(x) { return hullSection(clamp(x / HL, -1, 1)).ys; }

function buildHull(zc, mat) {
  const out = zc >= 0 ? 1 : -1;
  // stations, dense at the ends, plus duplicated colour boundaries
  const BOW_CAP = 0.972, STERN_CAP = -0.988;
  const st = [];
  const NU = 56;
  for (let i = 0; i <= NU; i++) st.push({ u: -Math.cos(PI * i / NU), e: 0 });
  st.push({ u: BOW_CAP, e: -1 }, { u: BOW_CAP, e: 1 }, { u: STERN_CAP, e: -1 }, { u: STERN_CAP, e: 1 });
  st.sort((a, b) => a.u - b.u || a.e - b.e);
  // ring angles
  const bnd = [0.21 * PI, 0.355 * PI, 0.415 * PI, 0.945 * PI];
  const rb = [];
  const NB = 52;
  for (let i = 0; i < NB; i++) rb.push({ b: TAU * i / NB, e: 0 });
  for (const b of bnd) { rb.push({ b, e: -1 }, { b, e: 1 }); rb.push({ b: TAU - b, e: -1 }, { b: TAU - b, e: 1 }); }
  rb.sort((a, b) => a.b - b.b || a.e - b.e);
  const R = rb.length;
  const cWhite = new THREE.Color(COLORS.hull), cDeck = new THREE.Color(COLORS.hullDeck);
  const cBlue = new THREE.Color(COLORS.rubStrake), cKeel = new THREE.Color(COLORS.hullKeel);
  const colorAt = (u, beta) => {
    if (u > BOW_CAP || u < STERN_CAP) return cKeel;
    let b = beta > PI ? TAU - beta : beta;
    if (b < bnd[0]) return cDeck;
    if (b > bnd[1] && b < bnd[2]) return cBlue;
    if (b > bnd[3]) return cKeel;
    return cWhite;
  };
  const pos = [], col = [], idx = [];
  for (const s of st) {
    const sec = hullSection(s.u), x = s.u * HL;
    const uc = s.u + s.e * 1e-5;
    for (const r of rb) {
      const [dz, y] = hullRing(sec, r.b);
      pos.push(x, y, zc + out * dz);
      const c = colorAt(uc, r.b + r.e * 1e-5);
      col.push(c.r, c.g, c.b);
    }
  }
  const NS = st.length;
  for (let i = 0; i < NS - 1; i++) {
    for (let k = 0; k < R; k++) {
      const a = i * R + k, b = i * R + (k + 1) % R, c = (i + 1) * R + (k + 1) % R, d = (i + 1) * R + k;
      idx.push(a, b, c, a, c, d);
    }
  }
  // end caps (fan)
  for (const end of [0, NS - 1]) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < R; k++) { cx += pos[(end * R + k) * 3]; cy += pos[(end * R + k) * 3 + 1]; cz += pos[(end * R + k) * 3 + 2]; }
    const ci = pos.length / 3;
    pos.push(cx / R + (end ? 0.004 : -0.002), cy / R, cz / R);
    col.push(cKeel.r, cKeel.g, cKeel.b);
    for (let k = 0; k < R; k++) {
      const a = end * R + k, b = end * R + (k + 1) % R;
      if (end) idx.push(a, b, ci); else idx.push(a, ci, b); // wound to match the side quads
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  orientOutward(g);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.name = zc > 0 ? 'hullStbd' : 'hullPort';
  return m;
}

// Tramp weave (procedural, no canvas needed)
function weaveTexture() {
  const n = 16, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const gx = x % 4 === 0, gy = y % 4 === 0;
    const v = gx || gy ? 255 : (((x >> 2) + (y >> 2)) & 1 ? 150 : 120);
    const i = (y * n + x) * 4;
    data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- sail cloth shader
// MeshStandardMaterial patched with onBeforeCompile, so the sails keep every scene light, PCFSoft
// shadows, the PMREM environment, fog and env.js's underwater tint. Additions:
//  * back-lit transmission: RE_Direct is wrapped, so for the light whose direction matches the sun
//    uniform the far face's irradiance (already shadowed by the jib/main/crew via the shadow map) passes
//    through the dyed cloth, tinted by the panel colour (dye absorbs: colour^1.35, warm), with a forward
//    scatter lobe when the camera looks toward the sun through the sail; scaled by uSailTrans (daylight).
//  * cross-cut panel seams, luff sleeve, leech and foot tapes: double cloth, so they read as darker
//    lines against the light and are barely visible in reflection.
//  * shadow normal-offset is turned toward each directional light, so the 3 cm normalBias never puts a
//    single-surface sail in its own shadow on one tack (the vertex normal points to one side only).
//  * pass 2: woven sailcloth micro-grid (bump on the shading normal + roughness, faded below a pixel) and a
//    faint raised seam/tape ridge; vertex camber breathing with the pressure and a leech flutter (uSailMotion).
// Per-vertex attribute sailCoord = (v along the luff 0..1, f along the chord 0..1, chord at rest, m).
const SAIL_VS_PARS = /* glsl */`
attribute vec3 sailCoord;
varying vec3 vSailCoord;
uniform float uSailTime;
uniform vec4 uSailMotion;   // pass 2: pressure 0..1, leech flutter 0..1, phase, unused
vec3 sailShadowN( vec3 n, mat4 m ) {
  vec3 toL = -normalize( vec3( m[ 0 ][ 2 ], m[ 1 ][ 2 ], m[ 2 ][ 2 ] ) );
  return dot( n, toL ) < 0.0 ? -n : n;
}
`;
const SAIL_FS_PARS = /* glsl */`
uniform float uSailFloor;   // look 09: night floor share of the cloth colour
uniform vec3 uSailSun;      // world, toward the sun
uniform float uSailTrans;   // transmission strength (0 at night)
uniform float uSailLobe;
uniform vec3 uSailBack;     // look 07: LOOK.boat.sailBacklight, sailBacklightPower, daylight 0..1
uniform vec4 uSailBand;     // band from, band to (luff fraction), panels in band, chord scale (jib furl)
uniform vec4 uSailGeo;      // luff height m, seam slope, seam half width m, unused
uniform vec3 uSailTape;     // luff sleeve, leech tape, foot tape widths (m)
varying vec3 vSailCoord;
float sailSeamT;
`;
// pass 2: camber breathing (the belly swells and eases with the pressure pulses, more aloft) and a small, fast
// ripple running up the leech; along the cloth normal, a few cm at most (the CPU shape stays the reference)
const SAIL_VS_MOTION = /* glsl */`
{
  float sv = sailCoord.x, sf = clamp( sailCoord.y, 0.0, 1.0 ), ch = sailCoord.z;
  float P = uSailMotion.x, tt = uSailTime + uSailMotion.z;
  float belly = sin( 3.14159265 * sf ) * ( 0.35 + 0.65 * sv * ( 1.0 - 0.4 * sv ) );
  float br = P * ( 0.55 * sin( tt * 1.7 + sv * 1.3 ) + 0.3 * sin( tt * 2.9 + 0.7 ) + 0.15 * sin( tt * 5.3 + sf * 2.0 ) );
  float lm = smoothstep( 0.8, 1.0, sf ) * ( 0.4 + 0.6 * sv );
  float fl = uSailMotion.y * lm * ( 0.65 * sin( tt * 19.0 - sv * 26.0 ) + 0.35 * sin( tt * 31.0 - sv * 47.0 + 1.3 ) );
  vec3 sn = objectNormal / max( length( objectNormal ), 1e-6 );
  transformed += sn * ( ch * 0.011 * belly * br + 0.016 * fl ) * smoothstep( 0.0, 0.15, sf );   // pass 5: luff pinned to the mast
}
`;
const SAIL_FS_RE = /* glsl */`
void RE_Direct_Sail( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  vec3 sunV = normalize( ( viewMatrix * vec4( uSailSun, 0.0 ) ).xyz );
  float gate = smoothstep( 0.80, 0.96, dot( directLight.direction, sunV ) );
  float back = clamp( -dot( geometryNormal, directLight.direction ), 0.0, 1.0 );
  float lobe = pow( clamp( dot( -geometryViewDir, directLight.direction ), 0.0, 1.0 ), 8.0 );
  vec3 tint = pow( max( material.diffuseColor, vec3( 0.0 ) ), vec3( 1.35 ) ) * vec3( 1.0, 0.88, 0.72 );
  float k = uSailTrans * gate * sailSeamT * back * ( 0.35 + uSailLobe * lobe );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( tint ) * k;
  // sunset pass: warm rim where the cloth turns edge-on while you look toward the low sun (backlit only)
  float rim = pow( 1.0 - abs( dot( geometryNormal, geometryViewDir ) ), 3.0 ) * smoothstep( 0.1, 0.7, dot( -geometryViewDir, directLight.direction ) );
  reflectedLight.directDiffuse += directLight.color * ( tint * 0.5 + vec3( 0.16, 0.10, 0.05 ) ) * ( uSailTrans * gate * rim * 1.4 );
  // pass 4 ("RTX on"): broad warm glow from within when you look toward the low sun through the cloth
  // (pow(view·−sun, 3)); seams, tapes and the batten pockets (sailSeamT, the batten mesh) stay darker and opaque
  float glow = pow( clamp( dot( -geometryViewDir, directLight.direction ), 0.0, 1.0 ), 3.0 );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( tint * vec3( 1.0, 0.84, 0.6 ) ) * ( uSailTrans * gate * sailSeamT * sailSeamT * ( 0.3 + 0.7 * back ) * glow * 1.1 );
  // look 07 (the brief's formula): back = pow(sat(view·−sun), power) · sat(−n·sun), added as sun × cloth colour ×
  // sailBacklight, so each stripe glows in its own dye (orange glows orange); seams, tapes and battens stay dark.
  // Double-sided: three flips the normal on the back face, so from the sun side back is 0 (normally lit).
  float bk = pow( clamp( dot( -geometryViewDir, directLight.direction ), 0.0, 1.0 ), uSailBack.y ) * back;
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * ( uSailBack.x * uSailBack.z * gate * sailSeamT * sailSeamT * bk );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Sail
`;
const SAIL_FS_MAIN = /* glsl */`
{
  float sv = vSailCoord.x, sf = vSailCoord.y, sc = vSailCoord.z * uSailBand.w;
  float bandLen = max( uSailBand.y - uSailBand.x, 1e-3 );
  float panelM = max( uSailGeo.x * bandLen / max( uSailBand.z, 1.0 ), 0.05 );
  float s = ( sv + ( 1.0 - sf ) * uSailGeo.y - uSailBand.x ) / bandLen * uSailBand.z;
  float ds = max( fwidth( s ), 1e-4 );
  float hw = uSailGeo.z / panelM;
  float d = abs( fract( s + 0.5 ) - 0.5 );
  float seam = clamp( ( hw - d ) / ds + 0.5, 0.0, 1.0 ) * clamp( 2.0 * hw / ds, 0.0, 1.0 );
  float dL = sf * sc, dE = ( 1.0 - sf ) * sc, dF = sv * uSailGeo.x;
  float aL = max( fwidth( dL ), 1e-4 ), aE = max( fwidth( dE ), 1e-4 ), aF = max( fwidth( dF ), 1e-4 );
  float tape = max( max( 1.0 - smoothstep( uSailTape.x - aL, uSailTape.x + aL, dL ),
                         1.0 - smoothstep( uSailTape.y - aE, uSailTape.y + aE, dE ) ),
                    1.0 - smoothstep( uSailTape.z - aF, uSailTape.z + aF, dF ) );
  sailSeamT = ( 1.0 - 0.55 * seam ) * ( 1.0 - 0.6 * tape );
  diffuseColor.rgb *= 1.0 - 0.04 * seam - 0.05 * tape;   // pass 2: seams a touch fainter (was 0.05 / 0.06)
  // pass 2: woven sailcloth: warp along the chord, weft up the luff (2.8 cm), as a pillow bump on the shading
  // normal and a little roughness, faded out once the weave is under a pixel; plus a faint raised seam/tape ridge
  {
    float wu = dL / 0.028, wv = dF / 0.028;
    float fw = 1.0 - smoothstep( 0.18, 0.45, max( max( fwidth( wu ), fwidth( wv ) ), 1e-5 ) );
    float pil = sin( 6.2831853 * wu ) * sin( 6.2831853 * wv );
    float hgt = fw * 0.0006 * pil + 0.0010 * seam + 0.0007 * tape;
    vec3 sp = -vViewPosition, dpx = dFdx( sp ), dpy = dFdy( sp );
    vec3 r1 = cross( dpy, normal ), r2 = cross( normal, dpx );
    float det = dot( dpx, r1 );
    vec3 grad = sign( det ) * ( dFdx( hgt ) * r1 + dFdy( hgt ) * r2 );
    normal = normalize( abs( det ) * normal - grad );
    roughnessFactor = clamp( roughnessFactor + fw * 0.07 * pil + 0.05 * seam, 0.04, 1.0 );
  }
}
`;
const SAIL_SHADOW_FROM = 'shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias, 0 );';
const SAIL_SHADOWMAP_VERTEX = THREE.ShaderChunk.shadowmap_vertex.includes(SAIL_SHADOW_FROM)
  ? THREE.ShaderChunk.shadowmap_vertex.replace(SAIL_SHADOW_FROM,
    'shadowWorldPosition = worldPosition + vec4( sailShadowN( shadowWorldNormal, directionalShadowMatrix[ i ] ) * directionalLightShadows[ i ].shadowNormalBias, 0 );')
  : '#include <shadowmap_vertex>'; // different three.js: keep the stock chunk
function patchSailShader(shader, U) {
  Object.assign(shader.uniforms, U);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + SAIL_VS_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSailCoord = sailCoord;\n' + SAIL_VS_MOTION)
    .replace('#include <shadowmap_vertex>', SAIL_SHADOWMAP_VERTEX);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + SAIL_FS_PARS)
    .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + SAIL_FS_RE)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + SAIL_FS_MAIN)
    // look 09: a faint moonlit floor so the stripes never go to a black cutout (uSailFloor is 0 by day)
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse += material.diffuseColor * uSailFloor;');
}
// ---------------------------------------------------------------- pass 4 ("RTX on"): water bounce + caustics
// Hulls, trampoline, crossbars, fittings and foils: light reflected up off the lake (teal + sunset gold) on faces
// that look down, and an animated caustic shimmer on the hull bottoms and crossbars, both strongest just above the
// water and fading out as the boat climbs onto its foils; under water the foils get the caustics on their tops,
// fading with depth. uBncCol / uCausCol are set by setDaylight (dim silver-blue at night).
const BOUNCE_VS = /* glsl */`
{
  vec4 bncP = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
  bncP = instanceMatrix * bncP;
  #endif
  vBncW = ( modelMatrix * bncP ).xyz;
}
`;
const BOUNCE_FS_PARS = /* glsl */`
varying vec3 vBncW;
uniform vec3 uBncCol;
uniform vec3 uCausCol;
uniform float uBncTime;
uniform vec3 uRimCol;
uniform vec3 uDayRim;       // look 07: sunset rim colour × strength (0 at night)
uniform vec3 uRimSun;       // look 07: world, toward the sun
uniform float uRimPow;
uniform vec2 uWet;          // look 07: waterline band (m above the water), darkening (1 = none)
uniform vec3 uNavP[2];      // look 09: nav lights (world), colour × intensity (0 by day), range
uniform vec3 uNavC[2];
uniform float uNavR;
float bncCaustic( vec2 p, float t ) {
  vec2 q = p;
  float c = 0.0;
  for ( int i = 0; i < 3; i++ ) {
    float fi = float( i );
    q += vec2( sin( q.y * 1.7 + t * 1.3 + fi * 1.9 ), cos( q.x * 1.9 - t * 1.1 + fi * 2.7 ) ) * 0.42;
    c += abs( sin( q.x * 2.3 + q.y * 1.7 + fi ) );
  }
  c /= 3.0;
  return pow( clamp( 1.0 - c, 0.0, 1.0 ), 5.0 ) * 4.0;
}
`;
const BOUNCE_FS = /* glsl */`
{
  vec3 nW = normalize( inverseTransformDirection( normal, viewMatrix ) );
  float y = vBncW.y;
  float down = clamp( -nW.y, 0.0, 1.0 );
  if ( y >= 0.0 ) {
    float nearW = exp( -y / 0.8 );                       // bounce: strongest just above the lake
    float bnc = ( 0.25 + 0.75 * down ) * nearW;
    reflectedLight.indirectDiffuse += material.diffuseColor * uBncCol * bnc;
    reflectedLight.indirectSpecular += material.specularColor * uBncCol * bnc * 0.35;
    float cs = bncCaustic( vBncW.xz * 1.7, uBncTime ) * clamp( 0.3 + 0.9 * down, 0.0, 1.0 ) * exp( -y / 0.45 );
    reflectedLight.indirectDiffuse += material.diffuseColor * uCausCol * cs;
  } else {
    float dep = exp( y / 1.4 );                          // under water: caustics on the up-facing faces, fading with depth
    float cs = bncCaustic( vBncW.xz * 2.2, uBncTime * 1.2 ) * clamp( 0.35 + 0.65 * nW.y, 0.0, 1.0 ) * dep;
    reflectedLight.indirectDiffuse += material.diffuseColor * uCausCol * cs * 0.8;
  }
  // pass 5: cool-silver moon rim (night only; uRimCol is 0 by day) so the silhouette reads on dark water
  float rimF = pow( 1.0 - clamp( abs( dot( normal, geometryViewDir ) ), 0.0, 1.0 ), 3.0 );
  reflectedLight.indirectDiffuse += uRimCol * rimF * ( 0.35 + 0.65 * material.diffuseColor );
  // look 07: a warm sun rim on the edges, strongest when the sun is behind the boat (separates it from the water)
  {
    vec3 sunV = normalize( ( viewMatrix * vec4( uRimSun, 0.0 ) ).xyz );
    float behind = smoothstep( -0.1, 0.75, dot( -geometryViewDir, sunV ) );
    float rimD = pow( 1.0 - clamp( abs( dot( normal, geometryViewDir ) ), 0.0, 1.0 ), uRimPow );
    reflectedLight.indirectDiffuse += uDayRim * rimD * behind * ( 0.4 + 0.6 * material.diffuseColor );
  }
  // look 09: the red/green nav lights as two short-range point lights on the boat's own materials (no shadows,
  // no extra scene lights, so the rest of the scene and the light count stay as they were)
  for ( int i = 0; i < 2; i++ ) {
    vec3 nd = uNavP[ i ] - vBncW; float nl = length( nd );
    vec3 nv = normalize( ( viewMatrix * vec4( nd / max( nl, 1e-3 ), 0.0 ) ).xyz );
    float na = pow( clamp( 1.0 - nl / uNavR, 0.0, 1.0 ), 2.0 ) / ( 1.0 + 4.0 * nl * nl );
    reflectedLight.directDiffuse += uNavC[ i ] * material.diffuseColor * na * ( 0.25 + 0.75 * clamp( dot( normal, nv ), 0.0, 1.0 ) );
  }
  // look 07: a wetter, darker band just above the waterline (hull only: uWet.y is 1 elsewhere)
  if ( uWet.y < 1.0 ) {
    float wet = 1.0 - smoothstep( 0.0, uWet.x, y );
    float wk = mix( 1.0, uWet.y, wet );
    reflectedLight.directDiffuse *= wk; reflectedLight.indirectDiffuse *= wk;
  }
}
`;
function patchBounce(m, U) {
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (shader, r) => {
    if (prev) prev.call(m, shader, r);
    if (!shader.fragmentShader.includes('#include <lights_fragment_end>')) return;
    Object.assign(shader.uniforms, U);
    shader.vertexShader = 'varying vec3 vBncW;\n' + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + BOUNCE_VS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BOUNCE_FS_PARS)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + BOUNCE_FS);
  };
  m.customProgramCacheKey = () => (prevKey ? prevKey.call(m) : '') + '|bnc2';
  return m;
}
// look 07: opacity of thin lines falls from 1 (riggingFadeNear) to riggingMinOpacity (riggingFadeFar)
function patchRigFade(m) {
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.transparent = true;
  m.onBeforeCompile = (shader, r) => {
    if (prev) prev.call(m, shader, r);
    if (!shader.fragmentShader.includes('#include <opaque_fragment>')) return;
    shader.uniforms.uRigFade = { value: new THREE.Vector3(LOOK.boat.riggingFadeNear, LOOK.boat.riggingFadeFar, LOOK.boat.riggingMinOpacity) };
    shader.fragmentShader = 'uniform vec3 uRigFade;\n' + shader.fragmentShader.replace('#include <opaque_fragment>',
      'diffuseColor.a *= mix( 1.0, uRigFade.z, smoothstep( uRigFade.x, uRigFade.y, length( vViewPosition ) ) );\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => (prevKey ? prevKey.call(m) : '') + '|rigfade';
  return m;
}
// shared: { uSailSun, uSailTrans, uSailLobe } uniform objects; band: { from, to, panels, H, slope }
function makeSailMaterial(hex, shared, band) {
  const C = RIG.cloth;
  const m = new THREE.MeshStandardMaterial({
    color: hex, roughness: LOOK.materials.sailRoughness, metalness: 0, side: THREE.DoubleSide,   // look pass 02: 0.62 → 0.8
    emissive: new THREE.Color(hex).multiplyScalar(0.05),
  });
  const U = {
    ...shared,
    uSailBand: { value: new THREE.Vector4(band.from, band.to, band.panels, 1) },
    uSailGeo: { value: new THREE.Vector4(band.H, band.slope, C.seamHalfW, 0) },
    uSailTape: { value: new THREE.Vector3(C.tapeLuff, C.tapeLeech, C.tapeFoot) },
    uSailMotion: { value: new THREE.Vector4(0.5, 0.3, band.phase || 0, 0) },
  };
  m.userData.sailU = U;
  m.onBeforeCompile = (shader) => patchSailShader(shader, U);
  m.customProgramCacheKey = () => 'boat-sail-cloth-v4';
  return m;
}
const DEFAULT_SUN = (() => { // atmosphere.js default: elevation 14°, bearing 215°
  const h = bearingToDir(215), e = 14 * PI / 180;
  return new THREE.Vector3(h.x * Math.cos(e), Math.sin(e), h.z * Math.cos(e)).normalize();
})();
const MAIN_LUFF_H = RIG.mainHeadY - RIG.mainTack[1];
const JIB_LUFF_L = Math.hypot(RIG.jibHead[0] - RIG.jibTack[0], RIG.jibHead[1] - RIG.jibTack[1], RIG.jibHead[2] - RIG.jibTack[2]);

// ---------------------------------------------------------------- materials
function makeMaterials() {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const C = RIG.cloth;
  const sailU = {
    uSailSun: { value: DEFAULT_SUN.clone() },
    uSailTrans: { value: C.trans },
    uSailLobe: { value: C.transLobe },
    uSailTime: { value: 0 },
    uSailBack: { value: new THREE.Vector3(LOOK.boat.sailBacklight, LOOK.boat.sailBacklightPower, 1) },   // look 07
    uSailFloor: { value: 0 },   // look 09: night floor (LOOK.night.sailFloor)
  };
  const panels = (len) => Math.max(1, Math.round(len / C.panel));
  const sailMat = (hex, from, to, H, slope, phase = 0) =>
    makeSailMaterial(hex, sailU, { from, to, panels: panels((to - from) * H), H, slope, phase });
  const weave = weaveTexture();
  weave.repeat.set(36, 26);
  const bncU = {
    uBncCol: { value: new THREE.Color(0.1, 0.17, 0.15) },
    uCausCol: { value: new THREE.Color(0.11, 0.1, 0.07) },
    uBncTime: { value: 0 },
    uRimCol: { value: new THREE.Color(0, 0, 0) },   // pass 5: night moon rim
    // look 07: day rim (LOOK.boat), set by setDaylight / setSunDir
    uDayRim: { value: new THREE.Color(LOOK.boat.rimColor).multiplyScalar(LOOK.boat.rimStrength) },
    uRimSun: { value: DEFAULT_SUN.clone() }, uRimPow: { value: LOOK.boat.rimPower },
    uWet: { value: new THREE.Vector2(1, 1) },
    // look 09: nav lights (boat.update writes the world positions, setDaylight the colours)
    uNavP: { value: [new THREE.Vector3(0, -100, 0), new THREE.Vector3(0, -100, 0)] },
    uNavC: { value: [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)] },
    uNavR: { value: LOOK.night.navRange },
  };
  const hullBncU = { ...bncU, uWet: { value: new THREE.Vector2(LOOK.boat.waterlineBand, LOOK.boat.waterlineDark) } };
  const out = {
    // Gelcoat: a slightly satin pigmented base under a hard, glossy clear layer, so the PMREM sky (and
    // the clouds in it) runs as a crisp reflection along the topsides over a soft white body.
    // look pass 02: satin gelcoat (roughness 0.35, clearcoat 0.5 / 0.12) so the sunset reads as a soft warm sheen,
    // not a mirror; the vertex colours carry the off-white (LOOK.materials.white), never #fff
    hull: new THREE.MeshPhysicalMaterial({
      color: 0xffffff, vertexColors: true, roughness: LOOK.materials.hullRoughness, metalness: 0,
      clearcoat: LOOK.materials.hullClearcoat, clearcoatRoughness: LOOK.materials.hullClearcoatRoughness, specularIntensity: 0.6,
    }),
    fitting: std({ color: 0x2a2f35, roughness: 0.45, metalness: 0.45 }),
    fittingLight: std({ color: 0x8a939c, roughness: 0.35, metalness: 0.8 }),
    crossbar: std({ color: COLORS.crossbar, roughness: 0.3, metalness: 0.8 }),
    mast: std({ color: COLORS.mast, roughness: 0.35, metalness: 0.6 }),
    wire: std({ color: COLORS.rigging, roughness: 0.3, metalness: 0.85 }),
    rope: std({ color: 0xd9d4c6, roughness: 0.85, metalness: 0 }),
    ropeRed: std({ color: 0xb8322a, roughness: 0.8, metalness: 0 }),
    tramp: std({ color: COLORS.tramp, map: weave, roughness: LOOK.materials.trampRoughness, metalness: 0, side: THREE.DoubleSide }),
    strap: std({ color: 0x1c2a4a, roughness: 0.8 }),
    // Wet foils, struts and rudder blades: painted aluminium/composite (darkened by the water film) under a
    // near-mirror water film (clearcoat), so they flash the sky and the sun as they lift out of the lake.
    foil: new THREE.MeshPhysicalMaterial({
      color: COLORS.foilWet, roughness: 0.34, metalness: 0.45,
      clearcoat: 1.0, clearcoatRoughness: 0.03, specularIntensity: 1.0,
    }),
    batten: std({ color: 0x1b2027, roughness: 0.7, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }),
    telltale: std({ color: 0xd63a2f, roughness: 0.7, emissive: 0x200404 }),
    sailU,
    stripes: RIG.stripes.map(s => sailMat(s.color, s.from, s.to, MAIN_LUFF_H, C.seamSlopeMain)),
    jib: sailMat(RIG.jibColor, 0, 1, JIB_LUFF_L, C.seamSlopeJib, 1.9),
    jibRoll: std({ color: LOOK.materials.white, vertexColors: true, roughness: 0.7 }),
    suit: std({ color: COLORS.crewSuit, roughness: LOOK.materials.crewRoughness }),
    vest: std({ color: COLORS.crewVest, roughness: 0.6, emissive: new THREE.Color(COLORS.crewVest).multiplyScalar(0.04) }),
    skin: std({ color: COLORS.crewSkin, roughness: 0.75 }),
    cap: std({ color: 0x14213d, roughness: 0.7 }),
    shades: std({ color: LOOK.materials.black, roughness: 0.15, metalness: 0.6 }),
  };
  // look pass 02: how much of the sky (scene.environment, the PMREM bake) each kind of surface picks up
  const EI = LOOK.envMapIntensity;
  out.hull.envMapIntensity = EI.hull;
  for (const m of [...out.stripes, out.jib, out.jibRoll]) m.envMapIntensity = EI.sail;
  for (const k of ['tramp', 'strap', 'rope', 'ropeRed', 'batten']) out[k].envMapIntensity = EI.tramp;
  for (const k of ['fitting', 'fittingLight', 'crossbar', 'mast', 'wire', 'shades']) out[k].envMapIntensity = EI.metal;
  out.foil.envMapIntensity = EI.foil;
  for (const k of ['suit', 'vest', 'skin', 'cap', 'telltale']) out[k].envMapIntensity = EI.crew;
  patchBounce(out.hull, hullBncU);   // look 07: the hull gets the waterline band
  for (const k of ['tramp', 'crossbar', 'foil', 'fitting', 'fittingLight', 'strap']) patchBounce(out[k], bncU);
  for (const k of ['suit', 'vest', 'skin', 'cap']) patchBounce(out[k], bncU);   // look 07: the crew gets the rim too
  // look 07: thin rigging (stays, sheets) fades with distance instead of aliasing into a shimmer
  for (const k of ['wire', 'rope', 'ropeRed']) patchRigFade(out[k]);
  for (const m of [...(out.stripes || []), out.jib].filter(Boolean)) patchBounce(m, bncU);   // pass 5: sails get the moon rim + bounce too
  out.bncU = bncU;
  return out;
}

// ---------------------------------------------------------------- crew poses
// Crew-local frame: +x forward, +y up, +z OUTBOARD (toward the windward side); mirrored by scale.z.
// P pelvis, U torso up, F chest facing, fR/fL feet, hR (mainsheet, fwd) / hL (tiller ext, aft) hands.
const POSE = {
  tramp: {
    P: [0.00, 0.56, 0.64], U: [0, 1, 0.16], F: [0.45, 0, -0.9],
    fR: [0.58, 0.47, 0.20], fL: [0.34, 0.47, 0.10],
    hR: [0.30, 0.80, 0.32], hL: [-0.36, 0.72, 0.52], lever: CREW.lever.tramp,
  },
  hike: {
    P: [0.00, 0.61, 1.04], U: [0, 0.62, 0.8], F: [0.5, 0.2, -0.8],
    fR: [0.36, 0.49, 0.42], fL: [0.12, 0.49, 0.36],
    hR: [0.32, 0.86, 0.78], hL: [-0.38, 0.74, 1.08], lever: CREW.lever.hike,
  },
  trapeze: {
    P: [-0.02, 0.88, 1.88], U: [0.04, 0.26, 0.97], F: [0.4, 0.9, 0],
    fR: [0.16, 0.50, 0.97], fL: [-0.18, 0.50, 0.96],
    hR: [0.30, 1.06, 1.98], hL: [-0.30, 0.86, 1.72], lever: CREW.lever.trapeze,
  },
};
const POSE_KEYS = ['P', 'U', 'F', 'fR', 'fL', 'hR', 'hL'];
function poseFrom(def) {
  const p = {};
  for (const k of POSE_KEYS) p[k] = VA(def[k]);
  p.U.normalize(); p.F.normalize();
  return p;
}

// two-bone IK: root -> joint -> end, pole is a direction hint
const _ikD = V(), _ikP = V();
function ik2(root, target, l1, l2, pole, joint, end) {
  _ikD.subVectors(target, root);
  let dist = _ikD.length();
  if (dist < 1e-6) { _ikD.set(0, -1, 0); dist = 1e-6; } else _ikD.multiplyScalar(1 / dist);
  const r = clamp(dist, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const a = (l1 * l1 - l2 * l2 + r * r) / (2 * r);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _ikP.copy(pole).addScaledVector(_ikD, -pole.dot(_ikD));
  if (_ikP.lengthSq() < 1e-8) _ikP.set(1, 0, 0).addScaledVector(_ikD, -_ikD.x);
  _ikP.normalize();
  joint.copy(root).addScaledVector(_ikD, a).addScaledVector(_ikP, h);
  end.copy(root).addScaledVector(_ikD, r);
}

// =====================================================================================
export function createBoat(opts = {}) {
  const group = new THREE.Group();
  group.name = 'Hobie14Turbo';
  const M = makeMaterials();
  const navRef = { g: null };   // look 09: the nav-light group, once built (update() runs during construction too)
  const add = (obj, parent = group) => { parent.add(obj); return obj; };

  // ------------------------------------------------------------ hulls
  const hullZ = HULL.centreZ;
  add(buildHull(hullZ, M.hull));
  add(buildHull(-hullZ, M.hull));

  // deck hatches + bow tangs
  const hatchGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.012, 20);
  for (const s of [1, -1]) {
    const h = add(new THREE.Mesh(hatchGeo, M.fitting));
    h.position.set(1.25, deckY(1.25) + 0.002, s * hullZ);
  }

  // ------------------------------------------------------------ raised frame: crossbars, side rails, tramp
  // H14 Turbo: the tramp is laced to a frame (two crossbars + two side rails) that stands on
  // castings above the hull decks, not to the hulls themselves.
  const cbY = HULL.crossbarX.map(() => HULL.tramY - 0.012);
  const cbGeo = new THREE.CylinderGeometry(0.034, 0.034, 2 * hullZ + 0.16, 18);
  HULL.crossbarX.forEach((x, i) => {
    const bar = add(new THREE.Mesh(cbGeo, M.crossbar));
    bar.rotation.x = HALF_PI;
    bar.position.set(x, cbY[i], 0);
    for (const s of [1, -1]) { // pylon casting from the deck up to the frame corner
      const dy = cbY[i] - deckY(x) + 0.02;
      const c = add(new THREE.Mesh(new THREE.BoxGeometry(0.15, dy, 0.13), M.fitting));
      c.position.set(x, deckY(x) - 0.01 + dy / 2, s * hullZ);
      const foot = add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.018, 0.17), M.fitting));
      foot.position.set(x, deckY(x) - 0.004, s * hullZ);
    }
  });
  const frontX = HULL.crossbarX[0], rearX = HULL.crossbarX[1];
  // side rails over the hull centrelines
  const railGeo = new THREE.BoxGeometry(frontX - rearX + 0.08, 0.05, 0.045);
  for (const s of [1, -1]) {
    const r = add(new THREE.Mesh(railGeo, M.crossbar));
    r.position.set((frontX + rearX) / 2, HULL.tramY - 0.01, s * hullZ);
  }
  // mast step casting
  const step = add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 16), M.fitting));
  step.position.set(RIG.mastX, cbY[0] + 0.02, 0);
  // dolphin striker + wires
  const dsTop = V(frontX, cbY[0] - 0.03, 0), dsBot = V(frontX, cbY[0] - 0.26, 0);
  setRod(add(makeRod(M.fittingLight, 8, true)), dsBot, dsTop, 0.012);
  for (const s of [1, -1]) setRod(add(makeRod(M.wire, 5)), dsBot, V(frontX, cbY[0] - 0.02, s * (hullZ - 0.06)), 0.0028);
  // traveller track on the rear crossbar
  const track = add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 1.62), M.fitting));
  track.position.set(rearX, cbY[1] + 0.038, 0);

  // tramp (sagging mesh) spanning rail to rail
  const trampHalfZ = hullZ - 0.03, tx0 = frontX - 0.04, tx1 = rearX + 0.04;
  const trampGeo = new THREE.PlaneGeometry(tx0 - tx1, 2 * trampHalfZ, 22, 14);
  trampGeo.rotateX(-HALF_PI);
  {
    const p = trampGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i) / (tx0 - tx1) + 0.5, b = p.getZ(i) / (2 * trampHalfZ) + 0.5;
      p.setY(i, -0.035 * Math.sin(PI * a) * Math.sin(PI * b));
    }
    trampGeo.computeVertexNormals();
  }
  const tramp = add(new THREE.Mesh(trampGeo, M.tramp));
  tramp.position.set((tx0 + tx1) / 2, HULL.tramY, 0);
  tramp.name = 'tramp';
  for (const s of [1, -1]) { // bolt-rope edges + hiking straps
    setRod(add(makeRod(M.fitting, 6, true)), V(tx1, HULL.tramY + 0.005, s * trampHalfZ), V(tx0, HULL.tramY + 0.005, s * trampHalfZ), 0.011);
    const strap = add(new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.012, 0.045), M.strap));
    strap.position.set(-0.55, HULL.tramY - 0.008, s * 0.30);
  }

  // ------------------------------------------------------------ mast (rotating, tapered aerofoil)
  const MAST_RINGS = 34, mastProf = nacaProfile(8, 0.62), MK = mastProf.length;
  const mastLE = 0.42, mastChordK = 2.5;
  const mastH = RIG.mastTopY - RIG.mastBaseY;
  const mastR = (h) => h < 0.55 ? RIG.mastRadius[0]
    : RIG.mastRadius[0] + (RIG.mastRadius[1] - RIG.mastRadius[0]) * Math.pow((h - 0.55) / 0.45, 1.3);
  const mastGeo = new THREE.BufferGeometry();
  const mastPos = new Float32Array((MAST_RINGS * MK + 2) * 3);
  mastGeo.setAttribute('position', new THREE.BufferAttribute(mastPos, 3).setUsage(THREE.DynamicDrawUsage));
  {
    const idx = [];
    for (let i = 0; i < MAST_RINGS - 1; i++) for (let k = 0; k < MK; k++) {
      const a = i * MK + k, b = i * MK + (k + 1) % MK, c = (i + 1) * MK + (k + 1) % MK, d = (i + 1) * MK + k;
      idx.push(a, b, c, a, c, d);
    }
    const bot = MAST_RINGS * MK, top = bot + 1;
    for (let k = 0; k < MK; k++) {
      idx.push(k, bot, (k + 1) % MK);
      const o = (MAST_RINGS - 1) * MK;
      idx.push(o + k, o + (k + 1) % MK, top);
    }
    mastGeo.setIndex(idx);
  }
  const mastMesh = add(new THREE.Mesh(mastGeo, M.mast));
  mastMesh.name = 'mast';
  mastMesh.frustumCulled = false;
  let mastWindingChecked = false;
  const mastState = { rot: 0, bend: 0 };
  const mastAxis = (y, out) => {
    const h = clamp((y - RIG.mastBaseY) / mastH, 0, 1);
    return out.set(RIG.mastX - mastState.bend * h * h, y, 0);
  };
  const _ma = V();
  const mastLast = { rot: NaN, bend: NaN };
  function updateMast() {
    // the mast shape depends only on rotation and bend: skip the rebuild when neither moved
    if (Math.abs(mastState.rot - mastLast.rot) < 2e-5 && Math.abs(mastState.bend - mastLast.bend) < 2e-6) return;
    mastLast.rot = mastState.rot; mastLast.bend = mastState.bend;
    const cr = Math.cos(mastState.rot), sr = Math.sin(mastState.rot);
    let o = 0;
    for (let i = 0; i < MAST_RINGS; i++) {
      const h = i / (MAST_RINGS - 1), y = RIG.mastBaseY + h * mastH;
      mastAxis(y, _ma);
      const c = mastR(h) * mastChordK;
      for (let k = 0; k < MK; k++) {
        const lx = (mastLE - mastProf[k][0]) * c, lz = mastProf[k][1] * c;
        // rotate about y: x' = x cos + z sin, z' = -x sin + z cos
        mastPos[o++] = _ma.x + lx * cr + lz * sr;
        mastPos[o++] = y;
        mastPos[o++] = -lx * sr + lz * cr;
      }
    }
    mastAxis(RIG.mastBaseY, _ma); mastPos[o++] = _ma.x; mastPos[o++] = _ma.y - 0.01; mastPos[o++] = 0;
    mastAxis(RIG.mastTopY, _ma); mastPos[o++] = _ma.x; mastPos[o++] = _ma.y + 0.02; mastPos[o++] = 0;
    mastGeo.attributes.position.needsUpdate = true;
    if (!mastWindingChecked) { orientOutward(mastGeo); mastWindingChecked = true; }
    normalsInPlace(mastGeo);
    boundsOnce(mastGeo);
  }
  // mast fittings
  const houndsRing = add(new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.06, 14), M.fitting));
  const mastCap = add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.05), M.fitting));
  // windex
  const windex = add(new THREE.Group());
  {
    setRod(add(makeRod(M.fitting, 5, true), windex), V(0, 0, 0), V(0, 0.12, 0), 0.004);
    const arm = add(new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.006, 0.006), M.fitting), windex);
    arm.position.set(0.0, 0.12, 0);
    const vane = add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.002), M.telltale), windex);
    vane.position.set(-0.13, 0.14, 0);
    const tip = add(new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.04, 8), M.telltale), windex);
    tip.rotation.z = -HALF_PI; tip.position.set(0.16, 0.12, 0);
  }

  // ------------------------------------------------------------ mainsail
  const mainBands = RIG.stripes.slice().sort((a, b) => a.from - b.from); // foot first
  const bandMat = mainBands.map(b => M.stripes[RIG.stripes.indexOf(b)]);
  const mainRowsV = [0];
  const mainRowBand = [];
  {
    const totalSegs = 25;
    mainBands.forEach((b, bi) => {
      const n = Math.max(3, Math.round((b.to - b.from) * totalSegs));
      for (let j = 1; j <= n; j++) mainRowsV.push(b.from + (b.to - b.from) * j / n);
      mainRowBand.push(n);
    });
  }
  const MR = mainRowsV.length, MC = 13;
  const mainGeo = new THREE.BufferGeometry();
  const mainPos = new Float32Array(MR * MC * 3);
  mainGeo.setAttribute('position', new THREE.BufferAttribute(mainPos, 3).setUsage(THREE.DynamicDrawUsage));
  {
    const idx = [];
    for (let r = 0; r < MR - 1; r++) for (let c = 0; c < MC - 1; c++) {
      const a = r * MC + c, b = a + 1, d = a + MC, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    mainGeo.setIndex(idx);
    let row = 0;
    mainRowBand.forEach((n, bi) => {
      mainGeo.addGroup(row * (MC - 1) * 6, n * (MC - 1) * 6, bi);
      row += n;
    });
  }
  const mainMesh = add(new THREE.Mesh(mainGeo, bandMat));
  mainMesh.name = 'mainsail';
  mainMesh.frustumCulled = false;
  const mainFootLen = Math.hypot(RIG.mainClew[0] - RIG.mainTack[0], RIG.mainClew[2] - RIG.mainTack[2]);
  const mainTackY = RIG.mainTack[1], mainHeadY = RIG.mainHeadY;
  const mainHeadChord = 0.34;
  const mainChord = (v) => mainFootLen * (1 - v) + mainHeadChord * v
    + RIG.mainRoach * Math.pow(Math.max(0, Math.sin(PI * Math.pow(v, 0.85))), 0.6);
  // camber section: sin(pi f^p) puts the maximum draft at f = 0.5^(1/p)
  const camberShape = (f, p = 0.82) => Math.sin(PI * Math.pow(f, p));
  // pass 5: zero displacement at the luff (f = 0), full from 15 % of the chord aft
  const luffPin = (f) => { const t = Math.min(Math.max(f / 0.15, 0), 1); return t * t * (3 - 2 * t); };
  const drP = (pos) => Math.log(0.5) / Math.log(clamp(pos, 0.25, 0.6));
  // draft vs height, = 1 at mid-height (fuller low-mid, flatter head)
  const mainProf = (v) => (0.82 + 0.18 * Math.sin(PI * v)) * (1 - 0.35 * v * v * v) / 0.95625;
  // rest chord per row for the cloth shader (seams, tapes)
  {
    const sc = new Float32Array(MR * MC * 3);
    let o = 0;
    for (let r = 0; r < MR; r++) for (let c = 0; c < MC; c++) { sc[o++] = mainRowsV[r]; sc[o++] = c / (MC - 1); sc[o++] = mainChord(mainRowsV[r]); }
    mainGeo.setAttribute('sailCoord', new THREE.BufferAttribute(sc, 3));
  }
  // per-frame sail parameters. angle = displayed (spring-smoothed) sheet angle; leeS = smoothed camber
  // side (+1 starboard), passes through 0 while the sail crosses the centreline in a tack or gybe;
  // depth = draft/chord at mid-height (smoothed); p = draft-position exponent; luffV = visible luffing.
  const SP = { angle: 0, vel: 0, load: 0.5, luff: 0, luffV: 0, lee: 1, leeS: 1, twist: 0.15, t: 0,
    depth: 0.1, p: 0.82, init: false };
  const _sp = V(), _lp = V();
  function mainPoint(v, f, out) {
    const y = mainTackY + v * (mainHeadY - mainTackY);
    const h = clamp((y - RIG.mastBaseY) / mastH, 0, 1);
    mastAxis(y, _lp);
    const rAft = mastR(h) * mastChordK * (1 - mastLE) * 0.92;
    _lp.x -= rAft * Math.cos(mastState.rot); _lp.z += rAft * Math.sin(mastState.rot);
    const th = SP.angle + SP.leeS * SP.twist * Math.pow(v, 1.5);
    const ct = Math.cos(th), st = Math.sin(th);
    const c = mainChord(v);
    const L = SP.luffV;
    // camber (on the leeward side), shrinking as the sail luffs
    let n = SP.leeS * c * SP.depth * mainProf(v) * (1 - 0.8 * L) * camberShape(f, SP.p);
    const t = SP.t;
    // luff flutter + backwinding bubble
    if (L > 0.001) {
      const lf = Math.pow(1 - f, 1.3);
      n -= SP.leeS * L * c * 0.05 * lf * lf;
      n += L * (0.03 + 0.07 * L) * lf * Math.sin(t * 13.0 + v * 9.0 - f * 6.0) * (0.6 + 0.4 * Math.sin(t * 3.1 + v * 2.3));
    }
    // leech flutter + breathing ripple
    n += (0.006 + 0.03 * L) * Math.pow(f, 4) * Math.sin(t * 8.5 + v * 7.0);
    n += SP.leeS * 0.004 * Math.sin(t * 1.3 + v * 2.0) * camberShape(f);
    n *= luffPin(f);   // pass 5: luff locked to the mast; only the body and leech move
    out.set(_lp.x - ct * c * f + st * n, y, _lp.z + st * c * f + ct * n);
    return out;
  }
  // battens (two parallel strips offset ±4.5 mm along the sail normal so neither side z-fights with the cloth)
  const BATTEN_V = [0.12, 0.25, 0.38, 0.51, 0.63, 0.75, 0.86, 0.94];
  const BS = 12, bW = 0.018, bOff = 0.0045;
  const battenGeo = new THREE.BufferGeometry();
  const battenPos = new Float32Array(BATTEN_V.length * 2 * (BS + 1) * 2 * 3);
  battenGeo.setAttribute('position', new THREE.BufferAttribute(battenPos, 3).setUsage(THREE.DynamicDrawUsage));
  {
    const idx = [];
    for (let s = 0; s < BATTEN_V.length * 2; s++) for (let i = 0; i < BS; i++) {
      const o = s * (BS + 1) * 2 + i * 2;
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    battenGeo.setIndex(idx);
  }
  const battenMesh = add(new THREE.Mesh(battenGeo, M.batten));
  battenMesh.frustumCulled = false;
  battenMesh.renderOrder = 1;
  const telltales = [0.42, 0.62, 0.8].map(v => ({ v, mesh: add(makeRod(M.telltale, 4, true)) }));
  // clew hardware + mainsheet
  const clewBlock = add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), M.fitting));
  const travCar = add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, 0.08), M.fitting));
  const travBlock = add(new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), M.fitting));
  const sheetParts = [0, 1, 2, 3].map(() => add(makeRod(M.rope, 5)));
  const sheetTail = add(makeRod(M.rope, 5));
  // per-frame scratch (no allocations in update)
  const _ttA = V(), _ttB = V(), _sheetBot = V(), _sheetTop = V();
  const mainOut = { clew: V(), car: travBlock.position };

  function updateMain() {
    let o = 0;
    for (let r = 0; r < MR; r++) for (let c = 0; c < MC; c++) {
      mainPoint(mainRowsV[r], c / (MC - 1), _sp);
      mainPos[o++] = _sp.x; mainPos[o++] = _sp.y; mainPos[o++] = _sp.z;
    }
    mainGeo.attributes.position.needsUpdate = true;
    normalsInPlace(mainGeo);
    boundsOnce(mainGeo);
    o = 0;
    const dv = bW / (mainHeadY - mainTackY);
    for (const bv of BATTEN_V) {
      const th = SP.angle + SP.leeS * SP.twist * Math.pow(bv, 1.5);
      const nx = Math.sin(th) * bOff, nz = Math.cos(th) * bOff;
      for (const sgn of [1, -1]) for (let i = 0; i <= BS; i++) {
        const f = 0.02 + 0.98 * i / BS;
        mainPoint(bv - dv, f, _sp); battenPos[o++] = _sp.x + nx * sgn; battenPos[o++] = _sp.y; battenPos[o++] = _sp.z + nz * sgn;
        mainPoint(bv + dv, f, _sp); battenPos[o++] = _sp.x + nx * sgn; battenPos[o++] = _sp.y; battenPos[o++] = _sp.z + nz * sgn;
      }
    }
    battenGeo.attributes.position.needsUpdate = true;
    normalsInPlace(battenGeo);
    boundsOnce(battenGeo);
    // telltales stream aft off the leech
    for (const tt of telltales) {
      const a = mainPoint(tt.v, 1, _ttA);
      const th = SP.angle + SP.leeS * SP.twist * Math.pow(tt.v, 1.5);
      const fl = (0.05 + 0.25 * SP.luffV) * Math.sin(SP.t * 11 + tt.v * 20);
      const b = _ttB.set(a.x - Math.cos(th + fl) * 0.2, a.y - 0.02 - 0.06 * SP.luffV, a.z + Math.sin(th + fl) * 0.2);
      setRod(tt.mesh, a, b, 0.006);
    }
    // clew + traveller + mainsheet tackle
    const clew = mainPoint(0, 1, mainOut.clew);
    clewBlock.position.copy(clew).y -= 0.03;
    const carZ = clamp(clew.z, -0.78, 0.78);
    travCar.position.set(rearX, cbY[1] + 0.055, carZ);
    travBlock.position.set(rearX, cbY[1] + 0.10, carZ);
    const top = clewBlock.position, bot = travBlock.position;
    for (let i = 0; i < sheetParts.length; i++) {
      const off = (i - 1.5) * 0.012;
      setRod(sheetParts[i], _sheetBot.set(bot.x + off, bot.y, bot.z), _sheetTop.set(top.x + off, top.y, top.z), 0.003);
    }
    return mainOut;
  }

  // ------------------------------------------------------------ jib (roller furling)
  const jT = VA(RIG.jibTack), jH = VA(RIG.jibHead), jC = VA(RIG.jibClew);
  const jAxis = V().subVectors(jH, jT).normalize();
  const JR = 13, JC = 9;
  const jibGeo = new THREE.BufferGeometry();
  const jibPos = new Float32Array(JR * JC * 3);
  jibGeo.setAttribute('position', new THREE.BufferAttribute(jibPos, 3).setUsage(THREE.DynamicDrawUsage));
  {
    const idx = [];
    for (let r = 0; r < JR - 1; r++) for (let c = 0; c < JC - 1; c++) {
      const a = r * JC + c, b = a + 1, d = a + JC, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    jibGeo.setIndex(idx);
  }
  const jibMesh = add(new THREE.Mesh(jibGeo, M.jib));
  jibMesh.name = 'jib';
  jibMesh.frustumCulled = false;
  // furled roll on the stay
  const ROLL_R = 20, ROLL_K = 10;
  const rollGeo = new THREE.BufferGeometry();
  const rollPos = new Float32Array((ROLL_R * ROLL_K + 1) * 3);
  rollGeo.setAttribute('position', new THREE.BufferAttribute(rollPos, 3).setUsage(THREE.DynamicDrawUsage));
  {
    const idx = [], col = [];
    const cj = new THREE.Color(RIG.jibColor);
    for (let r = 0; r < ROLL_R; r++) for (let k = 0; k < ROLL_K; k++) {
      const ph = TAU * k / ROLL_K + (r / (ROLL_R - 1)) * 34;
      const s = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(ph));
      col.push(cj.r * s, cj.g * s, cj.b * s);
    }
    col.push(cj.r * 0.6, cj.g * 0.6, cj.b * 0.6);
    for (let r = 0; r < ROLL_R - 1; r++) for (let k = 0; k < ROLL_K; k++) {
      const a = r * ROLL_K + k, b = r * ROLL_K + (k + 1) % ROLL_K, c = (r + 1) * ROLL_K + (k + 1) % ROLL_K, d = (r + 1) * ROLL_K + k;
      idx.push(a, b, c, a, c, d);
    }
    const tip = ROLL_R * ROLL_K;
    for (let k = 0; k < ROLL_K; k++) idx.push((ROLL_R - 1) * ROLL_K + k, (ROLL_R - 1) * ROLL_K + (k + 1) % ROLL_K, tip);
    rollGeo.setIndex(idx);
    rollGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }
  const rollMesh = add(new THREE.Mesh(rollGeo, M.jibRoll));
  rollMesh.name = 'jibRoll';
  rollMesh.frustumCulled = false;
  let rollWindingChecked = false;
  const rE1 = V().crossVectors(jAxis, V(0, 0, 1)).normalize();
  const rE2 = V().crossVectors(jAxis, rE1).normalize();
  // drum + swivel + furling line
  const drum = add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.055, 18), M.fitting));
  drum.position.copy(jT).addScaledVector(jAxis, -0.04);
  drum.quaternion.setFromUnitVectors(UP, jAxis);
  const drumSpool = add(new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 14), M.fittingLight));
  drumSpool.position.copy(drum.position).addScaledVector(jAxis, -0.04);
  drumSpool.quaternion.copy(drum.quaternion);
  const swivel = add(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.08, 10), M.fitting));
  swivel.position.copy(jH); swivel.quaternion.copy(drum.quaternion);
  setRod(add(makeRod(M.ropeRed, 5)), drumSpool.position, V(frontX + 0.02, cbY[0] + 0.03, 0.70), 0.003);
  setRod(add(makeRod(M.ropeRed, 5)), V(frontX + 0.02, cbY[0] + 0.03, 0.70), V(-0.4, HULL.tramY + 0.02, 0.62), 0.003);
  const VF = VA(RIG.forestayTack);
  setRod(add(makeRod(M.fittingLight, 6, true)), VF, drum.position, 0.006); // tack link
  const jibSheet1 = add(makeRod(M.rope, 5)), jibSheet2 = add(makeRod(M.rope, 5));
  const jibFairlead = add(new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), M.fitting));
  const jibClewRing = add(new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), M.fittingLight));
  const JP = { angle: 0, vel: 0, load: 0.5, luff: 0, luffV: 0, lee: 1, leeS: 1, twist: 0.12, furl: 1, t: 0,
    depth: 0.1, p: 0.82 };
  const _jl = V(), _jc = V(), _jn = V(), _je = V();
  const _jClew = V(), _jFair = V(), _jCleat = V();
  {
    const sc = new Float32Array(JR * JC * 3);
    let o = 0;
    for (let r = 0; r < JR; r++) for (let c = 0; c < JC; c++) {
      const v = r / (JR - 1);
      _jl.copy(jT).lerp(jH, v); _je.copy(jC).lerp(jH, v);
      sc[o++] = v; sc[o++] = c / (JC - 1); sc[o++] = _je.distanceTo(_jl);
    }
    jibGeo.setAttribute('sailCoord', new THREE.BufferAttribute(sc, 3));
  }
  function rotAboutAxis(vec, axis, ang) { return vec.applyAxisAngle(axis, ang); }
  function jibPoint(v, f, out) {
    _jl.copy(jT).lerp(jH, v);
    _je.copy(jC).lerp(jH, v);
    _jc.subVectors(_je, _jl);
    const chordLen = _jc.length();
    rotAboutAxis(_jc, jAxis, JP.angle + JP.leeS * JP.twist * Math.pow(v, 1.4));
    _jn.crossVectors(jAxis, _jc);
    if (_jn.lengthSq() > 1e-10) _jn.normalize();
    const F = JP.furl;
    const cl = chordLen * F;
    const L = JP.luffV;
    // draft/chord: JP.depth at mid-height, a little flatter toward the head
    let n = JP.leeS * cl * JP.depth * (1.075 - 0.15 * v) * (1 - 0.8 * L) * camberShape(f, JP.p);
    if (L > 0.001) {
      const lf = Math.pow(1 - f, 1.2);
      n += L * (0.025 + 0.055 * L) * lf * Math.sin(JP.t * 14 + v * 10 - f * 5) * (0.6 + 0.4 * Math.sin(JP.t * 2.7 + v));
      n -= JP.leeS * L * cl * 0.05 * lf * lf;
    }
    n += (0.004 + 0.02 * L) * Math.pow(f, 4) * Math.sin(JP.t * 9 + v * 6);
    n *= luffPin(f);   // pass 5: luff locked to the forestay
    out.copy(_jl).addScaledVector(_jc, f * F).addScaledVector(_jn, n);
    return out;
  }
  function updateJib() {
    const F = JP.furl;
    jibMesh.visible = F > 0.02;
    if (jibMesh.visible) {
      let o = 0;
      for (let r = 0; r < JR; r++) for (let c = 0; c < JC; c++) {
        jibPoint(r / (JR - 1), c / (JC - 1), _sp);
        jibPos[o++] = _sp.x; jibPos[o++] = _sp.y; jibPos[o++] = _sp.z;
      }
      jibGeo.attributes.position.needsUpdate = true;
      normalsInPlace(jibGeo);
      boundsOnce(jibGeo);
    }
    // roll: thicker at the bottom where more cloth is wound (depends only on the furl: rebuild on change)
    if (F !== rollLastF) updateRoll(F);
    updateJibRest();
  }
  let rollLastF = NaN;
  function updateRoll(F) {
    rollLastF = F;
    let o = 0;
    const spin = (1 - F) * 40;
    for (let r = 0; r < ROLL_R; r++) {
      const v = r / (ROLL_R - 1);
      _jl.copy(jT).lerp(jH, v);
      const rad = 0.009 + (1 - F) * 0.05 * Math.pow(1 - v, 0.85);
      for (let k = 0; k < ROLL_K; k++) {
        const a = TAU * k / ROLL_K + spin;
        rollPos[o++] = _jl.x + (rE1.x * Math.cos(a) + rE2.x * Math.sin(a)) * rad;
        rollPos[o++] = _jl.y + (rE1.y * Math.cos(a) + rE2.y * Math.sin(a)) * rad;
        rollPos[o++] = _jl.z + (rE1.z * Math.cos(a) + rE2.z * Math.sin(a)) * rad;
      }
    }
    _jl.copy(jH).addScaledVector(jAxis, 0.03);
    rollPos[o++] = _jl.x; rollPos[o++] = _jl.y; rollPos[o++] = _jl.z;
    rollGeo.attributes.position.needsUpdate = true;
    if (!rollWindingChecked) {
      // roll is open at the bottom; check orientation with one quad (outward normal ~ radial)
      rollGeo.computeVertexNormals();
      const n = V().fromBufferAttribute(rollGeo.attributes.normal, ROLL_K * 3);
      const p = V().fromBufferAttribute(rollGeo.attributes.position, ROLL_K * 3).sub(V().copy(jT).lerp(jH, 3 / (ROLL_R - 1)));
      if (n.dot(p) < 0) { const ix = rollGeo.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
      rollWindingChecked = true;
    }
    normalsInPlace(rollGeo);
    boundsOnce(rollGeo);
  }
  function updateJibRest() {
    const F = JP.furl;
    const clew = jibPoint(0, 1, _jClew);
    if (F <= 0.02) { clew.copy(jT).addScaledVector(jAxis, 0.3); clew.x -= 0.04; }
    jibClewRing.position.copy(clew);
    const lee = JP.leeS < 0 ? -1 : 1;
    const fair = _jFair.set(-0.28, HULL.tramY + 0.04, lee * 0.62);
    jibFairlead.position.copy(fair);
    setRod(jibSheet1, clew, fair, 0.0032);
    setRod(jibSheet2, fair, _jCleat.set(-0.62, HULL.tramY + 0.03, lee * 0.18), 0.0032);
  }

  // ------------------------------------------------------------ standing rigging
  const shroudL = RIG.shrouds.map(s => VA(s));
  const shroudMeshes = shroudL.map(() => add(makeRod(M.wire, 5)));
  const adjusters = shroudL.map(() => add(makeRod(M.fitting, 6, true)));
  for (const c of shroudL) { // chainplate straps down the hull side
    setRod(add(makeRod(M.fittingLight, 6, true)), V(c.x, c.y - 0.15, Math.sign(c.z) * 1.093), c, 0.008);
  }
  const forestay = add(makeRod(M.wire, 5));
  const jibHalyard = add(makeRod(M.wire, 5));
  const bridle = [1, -1].map(s => {
    const x = 2.0, tang = V(x, deckY(x) - 0.01, s * hullZ);
    setRod(add(makeRod(M.wire, 5)), tang, VF, 0.0035);
    const t = add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.02), M.fittingLight));
    t.position.copy(tang);
    return tang;
  });
  void bridle;
  const trapWires = [1, -1].map(() => ({ wire: add(makeRod(M.wire, 5)), ring: add(new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 6, 12), M.fittingLight)) }));

  // ------------------------------------------------------------ foils
  const foilGroups = {};
  const foilLow = {};
  for (const id of FOIL_TYPES) {
    const f = FOILS[id];
    if (id === 'N') {   // stock boat: nothing hangs off the hulls
      const g = add(new THREE.Group()); g.name = 'foilN'; g.visible = false;
      foilGroups[id] = g; foilLow[id] = [f.points[0][0], -0.15, MOUNT_Z];
      continue;
    }
    const g = add(new THREE.Group());
    g.name = 'foil' + id;
    const mk = (geo) => { const m = new THREE.Mesh(geo, M.foil); m.userData.isFoil = true; m.userData.foil = id; return m; };
    for (const side of [1, -1]) {
      const mir = (p) => V(p[0], p[1], p[2] * side);
      let strutPts, strutChords;
      if (id === 'T') {
        strutPts = f.points.map(mir);
        strutPts[strutPts.length - 1].y -= 0.015; // tuck the strut into the nacelle
        strutChords = strutPts.map(() => f.segments[0].chord);
      } else {
        strutPts = f.points.map(mir);
        const sc = f.segments.map(s => s.chord);
        strutChords = strutPts.map((_, i) => i === 0 ? sc[0] : i === strutPts.length - 1 ? sc[sc.length - 1] : 0.5 * (sc[i - 1] + sc[i]));
      }
      // hidden extension up into the hull
      const top = strutPts[0].clone(); top.y += 0.26;
      strutPts.unshift(top); strutChords.unshift(strutChords[0]);
      add(mk(sweepFoil(strutPts, strutChords, { tipEnd: id !== 'T', t: 0.12 })), g);
      if (id === 'T') {
        const wp = f.wingPoints.map(mir);
        const wc = f.segments.filter(s => s.kind === 'wing')[0].chord;
        // gentle planform taper toward the tips
        add(mk(sweepFoil(wp, wp.map((_, i) => i === 1 ? wc : wc * 0.72), { tipStart: true, tipEnd: true })), g);
        const nac = new THREE.LatheGeometry(
          [0, 0.12, 0.2, 0.26, 0.3, 0.34, 0.5, 0.7, 0.86, 1].map((s, i, a) => {
            const r = 0.028 * Math.sqrt(Math.max(0, Math.sin(PI * Math.min(1, s * 1.05))));
            return new THREE.Vector2(i === 0 || i === a.length - 1 ? 0 : Math.max(0.004, r), -0.32 * s);
          }), 14);
        nac.rotateZ(-HALF_PI); // lathe axis y -> x (nose forward)
        orientOutward(nac); nac.computeVertexNormals();
        const nm = add(mk(nac), g);
        nm.position.set(wp[1].x + 0.12, wp[1].y, wp[1].z);
      }
    }
    // lowest point (for anchors)
    let low = f.points[0];
    for (const p of [...f.points, ...(f.wingPoints || [])]) if (p[1] < low[1]) low = p;
    foilLow[id] = low;
    // foil cassettes (mounting boxes on the inboard hull side)
    g.visible = false;
    foilGroups[id] = g;
  }
  for (const s of [1, -1]) {
    const cas = add(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.32, 0.07), M.fitting));
    // the cassette sits against the inboard hull side, under the tramp; the strut runs down its slot
    cas.position.set(FOILS.J.points[0][0], (0.20 + HULL.tramY - 0.04) / 2, s * MOUNT_Z);
    cas.scale.y = (HULL.tramY - 0.04 - 0.20) / 0.32;
    const plate = add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.015, 0.10), M.fittingLight));
    plate.position.set(FOILS.J.points[0][0], 0.195, s * MOUNT_Z);
  }

  // ------------------------------------------------------------ rudders + tiller gear
  const rudderPivots = [], rudderElevators = [];
  for (const side of [1, -1]) {
    const pv = add(new THREE.Group());
    pv.position.set(RUDDER.x, 0, side * RUDDER.z);
    pv.name = side > 0 ? 'rudderStbd' : 'rudderPort';
    const mk = (geo) => { const m = new THREE.Mesh(geo, M.foil); m.userData.isFoil = true; m.userData.rudder = true; return m; };
    const blade = RUDDER_FOIL.segments[0];
    const yTop = blade.a[1] + 0.32, yTip = blade.b[1];
    const bladePts = [V(0, yTop, 0), V(0, blade.a[1], 0), V(0, (blade.a[1] + yTip) / 2, 0), V(-0.015, yTip - 0.012, 0)];
    add(mk(sweepFoil(bladePts, [blade.chord, blade.chord, blade.chord * 0.95, blade.chord * 0.86], { le: 0.3 })), pv);
    const e1 = RUDDER_FOIL.segments[1], e2 = RUDDER_FOIL.segments[2];
    const ec = e1.chord;
    const ePts = [V(0, e1.a[1], (e1.a[2] - RUDDER.z) * side), V(0, e1.b[1], 0), V(0, e2.b[1], (e2.b[2] - RUDDER.z) * side)];
    if (side < 0) ePts.reverse();
    const elev = add(mk(sweepFoil(ePts, [ec * 0.75, ec * 1.15, ec * 0.75], { rake: RUDDER.elevatorRake, le: 0.45, tipStart: true, tipEnd: true })), pv);
    const bulb = add(mk(new THREE.SphereGeometry(0.022, 12, 8)), pv);
    rudderElevators.push(elev, bulb);
    bulb.scale.set(3.2, 1, 1); bulb.position.set(-0.01, yTip, 0);
    // rudder head casting on the stern deck
    const headY = deckY(RUDDER.x) + 0.05;
    const head = add(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.10, 0.075), M.fitting), pv);
    head.position.set(-0.03, headY, 0);
    const armTip = V(0.29, headY + 0.03, -0.21 * side);
    setRod(add(makeRod(M.crossbar, 8, true), pv), V(-0.02, headY + 0.02, 0), armTip, 0.014);
    rudderPivots.push({ pv, armTip, side });
  }
  const tillerBar = add(makeRod(M.crossbar, 8, true));
  const tillerUJ = add(new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), M.fitting));
  const extension = add(makeRod(M.fitting, 8, true));
  const extKnob = add(new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), M.fitting));

  // ------------------------------------------------------------ crew
  const crewGroup = add(new THREE.Group());
  crewGroup.name = 'crew';
  const sph = (r, mat, ws = 12, hs = 8) => add(new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), mat), crewGroup);
  const torso = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.26, 4, 14), M.suit), crewGroup);
  const vest = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.17, 4, 14), M.vest), crewGroup);
  const pelvis = sph(0.13, M.suit);
  const neck = add(makeRod(M.skin, 8, false), crewGroup);
  const head = sph(0.105, M.skin, 16, 12);
  const capG = new THREE.SphereGeometry(0.112, 16, 6, 0, TAU, 0, HALF_PI * 0.9);
  const cap = add(new THREE.Mesh(capG, M.cap), crewGroup);
  const brim = add(new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.01, 16), M.cap), crewGroup);
  const shades = add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.15), M.shades), crewGroup);
  const limb = () => ({
    a: add(makeRod(M.suit, 8, true), crewGroup), b: add(makeRod(M.suit, 8, true), crewGroup),
    j0: sph(0.05, M.suit, 10, 6), j1: sph(0.045, M.suit, 10, 6), end: null,
  });
  const armR = limb(), armL = limb(), legR = limb(), legL = limb();
  armR.end = sph(0.042, M.skin, 10, 6); armL.end = sph(0.042, M.skin, 10, 6);
  const footGeo = new THREE.BoxGeometry(0.24, 0.07, 0.095);
  legR.end = add(new THREE.Mesh(footGeo, M.cap), crewGroup);
  legL.end = add(new THREE.Mesh(footGeo, M.cap), crewGroup);

  const crewState = {
    cur: poseFrom(POSE.tramp), tgt: poseFrom(POSE.tramp),
    side: 1, x: -0.4, trapW: 0, tackTimer: 0, init: false,
  };
  const _R = V(), _N = V(), _H = V(), _sh = V(), _hip = V(), _j = V(), _e = V(), _pole = V(), _mtx = new THREE.Matrix4();
  const _hc = V(), _fd = V();
  const toBoat = (p, out) => out.set(p.x + crewGroup.position.x, p.y, p.z * crewState.side);
  const crewOut = { handR: V(), handL: V(), hook: V() };

  function placeOriented(mesh, center, F, U, R, sx, sy, sz) {
    _mtx.makeBasis(F, U, R);
    mesh.quaternion.setFromRotationMatrix(_mtx);
    mesh.position.copy(center);
    mesh.scale.set(sx, sy, sz);
  }
  function drawLimb(L, root, target, l1, l2, pole, r1, r2) {
    ik2(root, target, l1, l2, pole, _j, _e);
    setRod(L.a, root, _j, r1); setRod(L.b, _j, _e, r2);
    L.j0.position.copy(root); L.j1.position.copy(_j);
    return _e;
  }
  function updateCrew(S, dt) {
    const crew = S.crew || {};
    const mode = POSE[crew.mode] ? crew.mode : 'tramp';
    const side = crew.side < 0 ? -1 : 1;
    const cs = crewState;
    if (!cs.init) { cs.side = side; cs.x = clamp(num(crew.x, -0.4), CREW.xRange[0], CREW.xRange[1]); }
    if (side !== cs.side) {
      // mirror the current pose so the boat-frame position is continuous, then glide across
      for (const k of POSE_KEYS) cs.cur[k].z *= -1;
      cs.side = side;
      cs.tackTimer = 1.4;
    }
    crewGroup.scale.z = cs.side;
    const def = POSE[mode];
    const lev = num(crew.lever, def.lever);
    const dz = clamp(lev - def.lever, -0.3, 0.3);
    for (const k of POSE_KEYS) cs.tgt[k].set(def[k][0], def[k][1], def[k][2]);
    cs.tgt.U.normalize(); cs.tgt.F.normalize();
    cs.tgt.P.z += dz; cs.tgt.hR.z += dz; cs.tgt.hL.z += dz;
    cs.tackTimer = Math.max(0, cs.tackTimer - dt);
    const tau = cs.tackTimer > 0 ? 0.32 : 0.2;
    const k = cs.init ? 1 - Math.exp(-dt / tau) : 1;
    for (const key of POSE_KEYS) cs.cur[key].lerp(cs.tgt[key], k);
    cs.cur.U.normalize();
    cs.cur.F.addScaledVector(cs.cur.U, -cs.cur.F.dot(cs.cur.U));
    if (cs.cur.F.lengthSq() < 1e-6) cs.cur.F.set(1, 0, 0);
    cs.cur.F.normalize();
    cs.x = lerp(cs.x, clamp(num(crew.x, cs.x), CREW.xRange[0], CREW.xRange[1]), k);
    cs.trapW = lerp(cs.trapW, mode === 'trapeze' && cs.tackTimer <= 0 ? 1 : 0, k);
    cs.init = true;
    crewGroup.position.set(cs.x, HULL.tramY - 0.45, 0); // poses were authored for a tramp at y 0.45

    const { P, U, F } = cs.cur;
    _R.crossVectors(F, U).normalize();
    // torso, vest, pelvis
    _N.copy(P).addScaledVector(U, 0.5);
    placeOriented(torso, _H.copy(P).addScaledVector(U, 0.25), F, U, _R, 0.72, 1, 1.15);
    placeOriented(vest, _H.copy(P).addScaledVector(U, 0.31), F, U, _R, 0.8, 1, 1.2);
    placeOriented(pelvis, _H.copy(P).addScaledVector(U, 0.02), F, U, _R, 0.85, 0.75, 1.15);
    // head
    const hc = _H.copy(_N).addScaledVector(U, 0.14).addScaledVector(F, 0.015);
    setRod(neck, _N, hc, 0.048);
    head.position.copy(hc);
    placeOriented(cap, _hc.copy(hc).addScaledVector(U, 0.012), F, U, _R, 1, 1, 1);
    placeOriented(brim, _hc.copy(hc).addScaledVector(U, 0.05).addScaledVector(F, 0.075), F, U, _R, 1, 1, 0.9);
    placeOriented(shades, _hc.copy(hc).addScaledVector(F, 0.095).addScaledVector(U, 0.01), F, U, _R, 1, 1, 1);
    // arms
    for (let ai = 0; ai < 2; ai++) {
      const L = ai ? armL : armR, hand = ai ? cs.cur.hL : cs.cur.hR, s = ai ? -1 : 1;
      _sh.copy(_N).addScaledVector(_R, 0.19 * s).addScaledVector(U, -0.06);
      _pole.set(0, -0.7, 0).addScaledVector(_R, 0.5 * s).addScaledVector(F, -0.25);
      const e = drawLimb(L, _sh, hand, 0.29, 0.27, _pole, 0.045, 0.04);
      L.end.position.copy(e);
      toBoat(e, s > 0 ? crewOut.handR : crewOut.handL);
    }
    // legs
    for (let li = 0; li < 2; li++) {
      const L = li ? legL : legR, foot = li ? cs.cur.fL : cs.cur.fR, s = li ? -1 : 1;
      _hip.copy(P).addScaledVector(_R, 0.095 * s).addScaledVector(U, -0.04);
      _pole.set(0, 1, 0).addScaledVector(F, 0.4);
      const e = drawLimb(L, _hip, foot, 0.45, 0.45, _pole, 0.07, 0.055);
      const fd = _fd.set(F.x, 0, F.z);
      if (fd.lengthSq() < 0.04) fd.set(1, 0, 0);
      fd.normalize();
      L.end.position.copy(e).addScaledVector(fd, 0.07); L.end.position.y -= 0.035;
      L.end.rotation.set(0, Math.atan2(-fd.z, fd.x), 0);
    }
    toBoat(_H.copy(P).addScaledVector(F, 0.13).addScaledVector(U, 0.06), crewOut.hook);
  }

  // ------------------------------------------------------------ anchors
  const anchors = {
    bow: add(new THREE.Object3D()), mastHead: add(new THREE.Object3D()),
    foilStbd: add(new THREE.Object3D()), foilPort: add(new THREE.Object3D()),
    sternCentre: add(new THREE.Object3D()),
  };
  anchors.bow.position.set(HL - 0.03, deckY(HL - 0.05), 0);
  anchors.sternCentre.position.set(-HL, deckY(-HL + 0.02), 0);
  for (const [k, o] of Object.entries(anchors)) o.name = 'anchor_' + k;

  // ------------------------------------------------------------ API
  let currentFoil = null;
  function setFoil(id) {
    if (!FOILS[id]) return;
    currentFoil = id;
    for (const k of FOIL_TYPES) foilGroups[k].visible = k === id;
    for (const m of rudderElevators) m.visible = id !== 'N';   // stock rudders carry no elevator
    const lo = foilLow[id];
    anchors.foilStbd.position.set(lo[0], lo[1], Math.abs(lo[2]));
    anchors.foilPort.position.set(lo[0], lo[1], -Math.abs(lo[2]));
  }

  // ---- sail dynamics (visual only; the physics owns the forces)
  // Displayed sheet angle: critically damped spring (w 10 rad/s, capped 4.5 rad/s), so a tack or gybe
  // swings the sail across instead of snapping; dt <= 0 snaps.
  function chaseAngle(P, target, dt) {
    if (!(dt > 0) || !P.init) { P.angle = target; P.vel = 0; P.init = true; return; }
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, w = 10;
    for (let i = 0; i < n; i++) {
      P.vel = clamp(P.vel + (w * w * (target - P.angle) - 2 * w * P.vel) * h, -4.5, 4.5);
      P.angle += P.vel * h;
    }
  }
  // Camber side: follows the displayed angle; goes through 0 (flat, flogging) at the centreline.
  function chaseLee(P, fallback, dt) {
    const a = P.angle;
    const target = Math.abs(a) > 0.06 ? Math.sign(a) : Math.abs(a) > 1e-4 ? a / 0.06 : fallback;
    if (!(dt > 0)) P.leeS = target;
    else P.leeS += clamp(target - P.leeS, -6 * dt, 6 * dt);
    P.lee = P.leeS < 0 ? -1 : 1;
  }
  // Draft depth/chord at mid-height: deeper eased and in light air, flatter sheeted hard and in a breeze;
  // inflation needs pressure (load, apparent wind); a gust breathes the cloth out; smoothed (0.35 s).
  const W = { awsS: -1, gust: 0 };
  const SD = { side: 0, byLee: 0, shown: -1 };   // shown sail side (see updateSailDynamics)
  const BY_LEE_HOLD = 1.5;
  function camberTarget(P, CF, trim, windK, awsKt, t) {
    const depth = CF.base - CF.trimK * trim - CF.windK * windK;
    const fill = (0.55 + 0.45 * smooth01(P.load * 2.5)) * (0.35 + 0.65 * smooth01(awsKt / 5));
    const breath = 1 + 0.35 * W.gust + 0.025 * Math.sin(t * 0.83 + 1.7 * Math.sin(t * 0.29)) * (0.4 + 0.6 * windK);
    return depth * fill * breath;
  }
  function updateSailDynamics(S, sail, windSide, dt, t) {
    const wind = S.wind || {};
    const twsKt = num(wind.tws, 15 * KT) / KT;
    const aws = num(wind.aws, twsKt * KT);
    if (W.awsS < 0 || !(dt > 0)) W.awsS = aws;
    else W.awsS += (aws - W.awsS) * (1 - Math.exp(-dt / 2.5));
    W.gust = clamp((aws - W.awsS) / Math.max(W.awsS, 0.5), -0.3, 0.3);
    const awsKt = aws / KT;
    const windK = clamp((twsKt - 6) / 12, 0, 1);
    const k = dt > 0 ? 1 - Math.exp(-dt / 0.35) : 1;
    const D2R = PI / 180;
    // Which side the sails show on. The physics puts them to leeward of the apparent wind, so at dead
    // downwind (TWA ~180°, apparent wind ~astern) the sway in a chop flips that side back and forth (6 swings
    // in 2 min at TWA 180 in _boat/_boat_dead.mjs) and in a course gybe it can cross up to ~0.8 s before the
    // tack side does. On screen the boom stays to leeward of the tack (opposite the crew) and crosses when the
    // tack side flips (the gybe: crew, main and jib go together); only a by-the-lee state the physics holds
    // for BY_LEE_HOLD seconds is shown as such. Magnitudes are the physics' own.
    const tackLee = -windSide;
    if (windSide !== SD.side) { SD.side = windSide; SD.byLee = 0; }
    const rawM = num(sail.mainAngle, 0);
    const physSide = Math.abs(rawM) > 1e-3 ? Math.sign(rawM) : tackLee;
    SD.byLee = physSide === tackLee || !(dt > 0) ? 0 : SD.byLee + dt;
    const showSide = SD.byLee > BY_LEE_HOLD ? physSide : tackLee;
    SD.shown = showSide;
    // main: physics sheetToAngle = 4°..80° (+ crew ease); trim 1 = sheeted hard
    const mainT = clamp(Math.abs(rawM) * showSide, -1.55, 1.55);
    chaseAngle(SP, mainT, dt);
    chaseLee(SP, -windSide, dt);
    SP.load = clamp(num(sail.mainLoad, 0.5), 0, 1);
    SP.luff = clamp(num(sail.mainLuff, 0), 0, 1);
    SP.luffV = Math.max(SP.luff, 0.6 * (1 - Math.abs(SP.leeS)));
    const trimM = clamp(1 - (Math.abs(mainT) - 4 * D2R) / (76 * D2R), 0, 1);
    const CM = RIG.camberMain;
    SP.depth += (camberTarget(SP, CM, trimM, windK, awsKt, t) - SP.depth) * k;
    SP.p = drP(CM.posHard + (CM.posEased - CM.posHard) * (1 - trimM));
    SP.trim = trimM;
    // jib: sheetToAngle + 3°
    const jibT = clamp(Math.abs(num(sail.jibAngle, mainT * 0.8)) * showSide, -1.3, 1.3);
    chaseAngle(JP, jibT, dt);
    chaseLee(JP, SP.leeS < 0 ? -1 : 1, dt);
    JP.load = clamp(num(sail.jibLoad, 0.5), 0, 1);
    JP.luff = clamp(num(sail.jibLuff, 0), 0, 1);
    JP.luffV = Math.max(JP.luff, 0.6 * (1 - Math.abs(JP.leeS)));
    const trimJ = clamp(1 - (Math.abs(jibT) - 7 * D2R) / (76 * D2R), 0, 1);
    const CJ = RIG.camberJib;
    JP.depth += (camberTarget(JP, CJ, trimJ, windK, awsKt, t + 1.9) - JP.depth) * k;
    JP.p = drP(CJ.posHard + (CJ.posEased - CJ.posHard) * (1 - trimJ));
    JP.trim = trimJ;
  }

  const _a = V(), _b = V(), _c = V(), _hounds = V(), _tip = V();
  const _tips = [V(), V()];
  function update(S = {}) {
    const dt = clamp(num(S.dt, 1 / 60), 0, 0.1);
    const t = num(S.t, 0);
    if (S.foil && S.foil !== currentFoil) setFoil(S.foil);
    const sail = S.sail || {};
    const crew = S.crew || {};
    const windSide = crew.side < 0 ? -1 : 1;
    updateSailDynamics(S, sail, windSide, dt, t);
    // pass 2: vertex breathing / leech flutter drive (pressure from load and apparent wind, flutter grows luffing)
    {
      const awsK = clamp(W.awsS / KT / 14, 0.15, 1.2);
      M.sailU.uSailTime.value = t;
      M.bncU.uBncTime.value = t;   // pass 4: caustics
      const nvG = navRef.g; if (nvG && nvG.visible) { nvG.children[0].getWorldPosition(M.bncU.uNavP.value[0]); nvG.children[2].getWorldPosition(M.bncU.uNavP.value[1]); }   // look 09
      const drive = (mats, P) => { const pr = clamp((0.3 + 0.7 * P.load) * awsK * (1 + 1.5 * W.gust), 0, 1.2), fl = clamp((0.2 + 0.8 * P.luffV) * awsK, 0, 1);
        for (const m of mats) { const u = m.userData.sailU && m.userData.sailU.uSailMotion; if (u) { u.value.x = pr; u.value.y = fl; } } };
      drive(M.stripes, SP); drive([M.jib], JP);
    }

    // --- main + mast
    SP.twist = 0.05 + 0.22 * (1 - SP.load) + 0.08 * SP.luffV;
    SP.t = t;
    mastState.rot = clamp(SP.angle + SP.leeS * (0.18 + 0.32 * SP.load) * (1 - 0.6 * SP.luffV), -1.45, 1.45);
    mastState.bend = 0.015 + 0.075 * SP.load * (1 - SP.luffV);
    updateMast();
    const hounds = mastAxis(RIG.houndsY, _hounds);
    const tip = mastAxis(RIG.mastTopY, _tip);
    houndsRing.position.copy(hounds);
    mastCap.position.copy(tip).y += 0.02;
    mastCap.rotation.y = mastState.rot;
    windex.position.copy(tip).y += 0.045;
    windex.rotation.y = -num(S.wind && S.wind.awaLocal, 0);
    anchors.mastHead.position.copy(tip);
    const main = updateMain();

    // --- jib
    JP.furl = clamp(num(sail.jibFurl, 1), 0, 1);
    JP.twist = 0.07 + 0.18 * (1 - JP.load) + 0.06 * JP.luffV;
    JP.t = t;
    M.jib.userData.sailU.uSailBand.value.w = Math.max(JP.furl, 0.05);
    updateJib();

    // --- standing rigging
    for (let i = 0; i < shroudL.length; i++) {
      const c = shroudL[i];
      setRod(shroudMeshes[i], hounds, c, 0.0032);
      _a.copy(c).lerp(hounds, 0.035);
      setRod(adjusters[i], c, _a, 0.009);
    }
    setRod(forestay, _b.copy(hounds).add(_c.set(0.03, -0.02, 0)), VF, 0.0032);
    setRod(jibHalyard, jH, _b.copy(hounds).add(_c.set(0.03, 0.03, 0)), 0.0025);

    // --- crew
    updateCrew(S, dt);
    const cs = crewState;
    // trapeze wires: windward one runs to the harness when trapezing, otherwise stowed along the shroud
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1;
      const chain = shroudL[s > 0 ? 0 : 1];
      const stow = _a.copy(hounds).lerp(chain, 0.78);
      stow.z -= s * 0.04;
      const w = s === cs.side ? cs.trapW : 0;
      const end = _b.copy(stow).lerp(crewOut.hook, w);
      _c.copy(hounds); _c.y -= 0.04;
      setRod(trapWires[i].wire, _c, end, 0.0028);
      trapWires[i].ring.position.copy(end);
      trapWires[i].ring.rotation.set(0, 0, 0);
    }

    // --- rudders, tiller bar, extension
    const rud = clamp(num(S.rudder, 0), -0.6, 0.6);
    const tips = _tips;
    for (let i = 0; i < rudderPivots.length; i++) {
      const r = rudderPivots[i];
      r.pv.rotation.y = rud;
      tips[i].copy(r.armTip).applyAxisAngle(UP, rud).add(r.pv.position);
    }
    setRod(tillerBar, tips[0], tips[1], 0.011);
    const uj = _a.addVectors(tips[0], tips[1]).multiplyScalar(0.5);
    tillerUJ.position.copy(uj);
    const hand = crewOut.handL;
    const extDir = _b.subVectors(hand, uj);
    const extLen = extDir.length();
    const extEnd = _c.copy(uj).addScaledVector(extDir.normalize(), Math.max(extLen + 0.12, 0.3));
    setRod(extension, uj, extEnd, 0.011);
    extKnob.position.copy(extEnd);
    // mainsheet tail to the forward hand
    setRod(sheetTail, main.car, crewOut.handR, 0.0035);
  }

  // shadows
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  setFoil('J');
  update({
    t: 0, dt: 0, foil: 'J',
    sail: { mainAngle: -0.2, jibAngle: -0.18, jibFurl: 1, mainLuff: 0, jibLuff: 0, mainLoad: 0.6, jibLoad: 0.6 },
    crew: { x: -0.4, side: 1, mode: 'tramp', lever: CREW.lever.tramp },
    wind: { awaLocal: 0.6 },
  });

  // ------------------------------------------------------------ draw-call / shadow budget
  // Meshes the update loop moves, reshapes or hides (never merged). _boat_test.mjs checks this list
  // against what actually changes across tacks, furling, luffing, crew modes, rudder and foil swaps.
  const dynamic = new Set([mastMesh, houndsRing, mastCap, mainMesh, battenMesh, clewBlock, travCar, travBlock,
    sheetTail, jibMesh, rollMesh, jibSheet1, jibSheet2, jibFairlead, jibClewRing, forestay, jibHalyard,
    tillerBar, tillerUJ, extension, extKnob,
    ...telltales.map(t => t.mesh), ...sheetParts, ...shroudMeshes, ...adjusters,
    ...trapWires.flatMap(w => [w.wire, w.ring])]);
  const isCrew = (o) => { for (let q = o; q; q = q.parent) if (q === crewGroup) return true; return false; };
  // (a) shadow casters: hulls, foils, mast, sails, battens, tramp and the crew's body always cast, and the tramp and
  // hulls (every boat mesh) receive. Look pass 02: rods under LOOK.shadow.minRodRadius (6 mm: stays, shrouds, sheets,
  // about one texel of the 2048² ±5.2 m map, so they would only flicker) and parts whose bounding radius is under
  // LOOK.shadow.minCasterSize (15 cm: blocks, castings, rings, telltales, the crew's hands, cap and shades) do not cast.
  const keepCaster = new Set([mastMesh, mainMesh, battenMesh, jibMesh, rollMesh, tramp]);
  const _bb = new THREE.Box3(), _bs = V();
  if (opts.trimShadows !== false) group.traverse((o) => {
    if (!o.isMesh || keepCaster.has(o) || o.userData.isFoil || /^hull/.test(o.name)) return;
    if (o.userData.rod && !isCrew(o)) { if (o.scale.x < LOOK.shadow.minRodRadius || o.scale.y * 0.5 < LOOK.shadow.minCasterSize) o.castShadow = false; return; }
    const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
    _bb.copy(g.boundingBox).getSize(_bs).multiply(o.scale);
    if (_bs.length() * 0.5 < LOOK.shadow.minCasterSize) o.castShadow = false;
  });
  // (c) merge static parts that share a parent (boat root, a foil set, a rudder pivot), a material
  // and shadow flags into one mesh each. Only untextured, non-vertex-coloured materials; position +
  // normal only. The merged parts never move relative to each other, so the look is unchanged.
  if (opts.merge !== false) {
    const containers = new Set([group, ...Object.values(foilGroups), ...rudderPivots.map(r => r.pv)]);
    const buckets = new Map();
    for (const parent of containers) for (const o of parent.children) {
      if (!o.isMesh || dynamic.has(o) || Array.isArray(o.material) || o.material.map || o.material.vertexColors) continue;
      const g = o.geometry;
      if (!g.index || g.attributes.position.usage === THREE.DynamicDrawUsage || /^hull/.test(o.name)) continue;
      const key = [parent.uuid, o.material.uuid, o.castShadow, o.receiveShadow, !!o.userData.isFoil, o.renderOrder].join('|');
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(o);
    }
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const geos = list.map((o) => {
        o.updateMatrix();
        const g = new THREE.BufferGeometry();
        g.setIndex(o.geometry.index.clone());
        g.setAttribute('position', o.geometry.attributes.position.clone());
        if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
        g.setAttribute('normal', o.geometry.attributes.normal.clone());
        return g.applyMatrix4(o.matrix);
      });
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const first = list[0], parent = first.parent;
      const m = new THREE.Mesh(merged, first.material);
      m.name = 'merged:' + (first.userData.isFoil ? 'foil' : first.material.name || 'part') + ':' + list.length;
      m.castShadow = first.castShadow; m.receiveShadow = first.receiveShadow; m.renderOrder = first.renderOrder;
      Object.assign(m.userData, first.userData, { merged: list.length });
      delete m.userData.rod;
      for (const o of list) parent.remove(o);
      parent.add(m);
    }
  }
  // pass 5: navigation lights (night only): red port / green starboard at the bows, faint white masthead.
  // Unlit, bright enough for the night bloom; never merged, never cast shadows.
  const navLights = new THREE.Group(); navLights.name = 'navLights'; navLights.visible = false;
  {
    const bulb = new THREE.SphereGeometry(0.028, 8, 6), halo = new THREE.SphereGeometry(0.085, 10, 8);
    const mk = (hex, k, x, y, z, haloK) => {
      const c = new THREE.Color(hex).multiplyScalar(k);
      const b = new THREE.Mesh(bulb, new THREE.MeshBasicMaterial({ color: c, toneMapped: false }));
      const h = new THREE.Mesh(halo, new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(haloK), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      for (const m of [b, h]) { m.position.set(x, y, z); m.castShadow = false; m.receiveShadow = false; m.name = 'navLight'; navLights.add(m); }
    };
    const bx = HULL.halfLength * 0.9, by = HULL.sheerBow + 0.06;
    mk(0xff2a1c, 3.2, bx, by, -HULL.centreZ, 0.5);    // port: red
    mk(0x22ff6a, 2.6, bx, by, HULL.centreZ, 0.45);    // starboard: green
    mk(0xf2f4ff, 1.4, RIG.mastX, RIG.mastTopY + 0.06, 0, 0.18);   // masthead: faint white
  }
  group.add(navLights); navRef.g = navLights;
  // Hull, foil/strut and rudder meshes, for env's refraction-only layer (app.js marks them).
  const refractive = [];
  group.traverse((o) => { if (o.isMesh && (/^hull/.test(o.name) || o.userData.isFoil)) refractive.push(o); });

  // ---- lighting hooks
  // setSunDir(v): world direction TOWARD the sun (atmosphere.sunDir); the back-lit glow comes only from
  // the scene light whose direction matches it. setDaylight(0..1): glow strength (0 at night).
  function setSunDir(v) {
    if (!v) return;
    const u = M.sailU.uSailSun.value.set(num(v.x, 0), num(v.y, 1), num(v.z, 0));
    if (u.lengthSq() < 1e-12) u.copy(DEFAULT_SUN); else u.normalize();
    M.bncU.uRimSun.value.copy(u);   // look 07
  }
  // The small emissive lift of the sails, vest and telltales (shadowed cloth reads as dyed, not black) is
  // daylight too: at night it goes with the transmission, so nothing on the boat glows in the dark.
  const glowMats = [...M.stripes, M.jib, M.vest, M.telltale];
  const _bncGold = new THREE.Color();
  function setDaylight(d) {
    const k = clamp(num(d, 1), 0, 1);
    // fix list step 5: keep a small moonlit transmission at night (setSunDir gets env.moonDir then, so the
    // back-lit lobe follows the moon); emissive still goes to 0, so nothing glows
    M.sailU.uSailTrans.value = RIG.cloth.trans * (0.25 + 0.75 * k);
    // pass 4: water bounce (teal + sunset gold by day, a dim silver-blue at night) and caustics
    M.bncU.uBncCol.value.setRGB(0.012 + 0.088 * k, 0.02 + 0.15 * k, 0.03 + 0.12 * k).lerp(_bncGold.setRGB(0.3 * k + 0.012, 0.18 * k + 0.02, 0.07 * k + 0.03), 0.28 * k);
    M.bncU.uCausCol.value.setRGB(0.015 + 0.095 * k, 0.02 + 0.08 * k, 0.03 + 0.04 * k);
    const nk = 1 - smooth01(k * 3);   // pass 5: moon rim only once it is dark
    M.bncU.uRimCol.value.setRGB(0.131 * nk, 0.158 * nk, 0.21 * nk);   // fix list step 5: night rim 1.75× (was 0.075/0.09/0.12)
    M.bncU.uDayRim.value.set(LOOK.boat.rimColor).multiplyScalar(LOOK.boat.rimStrength * k);   // look 07: sunset rim by day only
    M.sailU.uSailBack.value.z = k;                                                             // look 07: backlight by day only
    for (const m of glowMats) m.emissiveIntensity = k;
    navLights.visible = k < 0.3;   // pass 5: nav lights at night only
    // look 09: their light on the hull and water, and a faint floor on the sails so the stripes stay readable
    const nk9 = navLights.visible ? LOOK.night.navIntensity : 0;
    M.bncU.uNavC.value[0].set(0xff2a1c).multiplyScalar(nk9); M.bncU.uNavC.value[1].set(0x22ff6a).multiplyScalar(nk9);
    M.sailU.uSailFloor.value = (1 - k) * LOOK.night.sailFloor;
  }
  // Measured sail shape at mid-height (boat-local), for tests and HUD/debug.
  function measure(pointFn, v) {
    const p0 = pointFn(v, 0, V()), p1 = pointFn(v, 1, V());
    const ch = V().subVectors(p1, p0), len = ch.length(); ch.multiplyScalar(1 / Math.max(len, 1e-6));
    let best = 0, bestF = 0; const off = V(), bestOff = V();
    for (let i = 1; i < 60; i++) {
      const f = i / 60, p = pointFn(v, f, V()).sub(p0);
      off.copy(p).addScaledVector(ch, -p.dot(ch));
      const d = off.length();
      if (d > best) { best = d; bestF = p.dot(ch) / len; bestOff.copy(off); }
    }
    return { draft: best / Math.max(len, 1e-6), pos: bestF, sideZ: Math.sign(bestOff.z) || 0, chord: len };
  }
  function sailStats() {
    return {
      main: { ...measure(mainPoint, 0.5), angle: SP.angle, leeS: SP.leeS, depth: SP.depth, trim: SP.trim, luffV: SP.luffV },
      jib: { ...measure(jibPoint, 0.5), angle: JP.angle, leeS: JP.leeS, depth: JP.depth, trim: JP.trim, luffV: JP.luffV },
    };
  }
  // Boat classes (classBoats.js): ILCA / AC75 / AC50 models sit beside the Hobie under one root; setBoatClass(id)
  // shows one ('hobie' or unknown: the Hobie) and update() drives whichever is shown.
  const root = new THREE.Group(); root.name = 'boatRoot'; root.add(group);
  const classBoats = createClassBoats(root);
  refractive.push(...classBoats.refractive);
  let classModel = null;
  function setBoatClass(id) {
    classModel = classBoats.models[id] || null;
    group.visible = !classModel;
    for (const m of Object.values(classBoats.models)) m.group.visible = m === classModel;
  }
  const updateShown = (S) => (classModel ? classModel.update(S) : update(S));
  return { group: root, setFoil, update: updateShown, setBoatClass, anchors, setSunDir, setDaylight, sailStats, sailMaterials: [...M.stripes, M.jib], refractive, navU: M.bncU, _dynamic: dynamic };
}
