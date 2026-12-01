// models/seagrass.js — broad-leaf aquatic plants (three color variants)
//
// img2threejs reconstruction from 3-angle reference:
//   • Lance-shaped blades, fountain silhouette, inner tall + outer arching
//   • Vertex gradient simulates SSS-like subsurface glow
//   • Drooping outer leaf variant (25% chance) for organic variation
//
// Exports:
//   createSeagrassModel(opts)   — teal/cyan   (Sagittaria, 46 cm)
//   createRedKelpModel(opts)    — maroon/red   (tall, sparse, wavy, 58 cm)
//   createAmberGrassModel(opts) — brown/amber  (wide, low, dense, 38 cm)
//
// All options: { leafCount, height, spread, leafWidth, seed }

import * as THREE from 'three';

// ── Deterministic PRNG (Mulberry32) ──────────────────────────────────────────
function mkRng(seed) {
  let s = (seed | 0) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

// ── Single leaf strip ─────────────────────────────────────────────────────────
function buildLeafGeo(arcAngle, arcRadius, height, width, twist, c0, c1) {
  const SEGS  = 12;
  const verts = (SEGS + 1) * 2;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const uv  = new Float32Array(verts * 2);
  const idx = new Uint16Array(SEGS * 6);
  const cosA = Math.cos(arcAngle), sinA = Math.sin(arcAngle);
  const tmp = new THREE.Color();

  for (let i = 0; i <= SEGS; i++) {
    const t = i / SEGS;
    // Width: quick ramp-up from base, plateau, sharp pointed tip
    const ramp  = Math.min(1.0, t * 7.0);
    const taper = 1.0 - Math.pow(Math.max(0.0, (t - 0.70) / 0.30), 1.5);
    const w = width * ramp * taper;

    // Spine: quadratic bezier — arc outward, tip curves back
    const mt = 1.0 - t;
    const sx = 2*mt*t * arcRadius*cosA + t*t * arcRadius*0.22*cosA;
    const sy = 2*mt*t * height*0.28     + t*t * height;
    const sz = 2*mt*t * arcRadius*sinA  + t*t * arcRadius*0.22*sinA;

    // Cross-section perpendicular to arc, with lengthwise twist
    const twA = arcAngle + twist * t;
    const nx = -Math.sin(twA), nz = Math.cos(twA);

    const v0 = i * 2, v1 = i * 2 + 1;
    pos[v0*3]   = sx - w*0.5*nx;  pos[v0*3+1] = sy;  pos[v0*3+2] = sz - w*0.5*nz;
    pos[v1*3]   = sx + w*0.5*nx;  pos[v1*3+1] = sy;  pos[v1*3+2] = sz + w*0.5*nz;

    // Color: power-curve ramp base → tip
    tmp.lerpColors(c0, c1, Math.pow(t, 0.60));
    col[v0*3] = col[v1*3]   = tmp.r;
    col[v0*3+1] = col[v1*3+1] = tmp.g;
    col[v0*3+2] = col[v1*3+2] = tmp.b;

    uv[v0*2] = 0; uv[v0*2+1] = t;
    uv[v1*2] = 1; uv[v1*2+1] = t;

    if (i < SEGS) {
      const ii = i * 6;
      idx[ii]   = v0;   idx[ii+1] = v1;   idx[ii+2] = v0+2;
      idx[ii+3] = v1;   idx[ii+4] = v1+2; idx[ii+5] = v0+2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv',       new THREE.BufferAttribute(uv,  2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

// ── Merge leaf geos into one Mesh (1 draw call per plant) ────────────────────
function mergeLeafGeos(geos) {
  let totalV = 0, totalI = 0;
  for (const g of geos) { totalV += g.getAttribute('position').count; totalI += g.index.count; }
  const pos = new Float32Array(totalV * 3);
  const col = new Float32Array(totalV * 3);
  const uv  = new Float32Array(totalV * 2);
  const idx = new Uint32Array(totalI);
  let vOff = 0, iOff = 0;
  for (const g of geos) {
    const vc = g.getAttribute('position').count;
    pos.set(g.getAttribute('position').array, vOff * 3);
    col.set(g.getAttribute('color').array,    vOff * 3);
    uv.set( g.getAttribute('uv').array,       vOff * 2);
    const srcIdx = g.index.array;
    for (let i = 0; i < srcIdx.length; i++) idx[iOff + i] = srcIdx[i] + vOff;
    vOff += vc; iOff += srcIdx.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  merged.setAttribute('uv',       new THREE.BufferAttribute(uv,  2));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  merged.computeVertexNormals();
  return merged;
}

// ── Shared plant builder ──────────────────────────────────────────────────────
function buildPlant(opts, c0, c1) {
  const {
    leafCount = 8,
    height    = 0.46,
    spread    = 0.13,
    leafWidth = 0.030,
    seed      = 0,
    twistScale = 1.0,   // multiplier on per-leaf twist range (red kelp = more wavy)
  } = opts;

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness:    0.30,
    metalness:    0.0,
    side:         THREE.DoubleSide,
    shadowSide:   THREE.FrontSide,
  });

  const rng = mkRng(seed);
  const leafGeos = [];

  for (let i = 0; i < leafCount; i++) {
    const angle = (i / leafCount) * Math.PI * 2 + (rng() - 0.5) * 0.55;
    const inner = rng() < 0.55;
    // 25% chance an outer leaf droops nearly horizontal — adds visual variety
    const droop = !inner && rng() < 0.25;

    // Height: wider range for more visible size variation between leaves
    const h = height * (
      inner ? 0.62 + rng()*0.46 :   // inner: 0.62–1.08× (tall & variable)
      droop ? 0.22 + rng()*0.22 :   // drooping: short, curls outward
              0.33 + rng()*0.46     // outer:  0.33–0.79× (short to medium)
    );

    // Arc radius: drooppers bow far out, inner leaves stay close to vertical
    const arc = spread * (
      inner ? 0.20 + rng()*0.32 :
      droop ? 1.10 + rng()*0.90 :   // droops way out
              0.45 + rng()*0.60
    );

    const w     = leafWidth * (0.58 + rng()*0.84);   // 0.58–1.42× width variation
    const twist = (rng() - 0.5) * 1.6 * twistScale;

    leafGeos.push(buildLeafGeo(angle, arc, h, w, twist, c0, c1));
  }

  const mesh = new THREE.Mesh(mergeLeafGeos(leafGeos), mat);
  mesh.castShadow    = false;
  mesh.receiveShadow = false;
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

// ── Public factories ──────────────────────────────────────────────────────────

// Green seagrass — Sagittaria type, NIC Beach shelf
export function createSeagrassModel(options = {}) {
  const g = buildPlant(
    { leafCount: 8, height: 0.46, spread: 0.13, leafWidth: 0.030, ...options },
    new THREE.Color(0x0b4a35),  // dark shadow-teal
    new THREE.Color(0x24d498),  // bright cyan-teal tip glow
  );
  g.name = 'Seagrass';
  return g;
}

// Red kelp — taller, sparser, wavier fronds; deep maroon → vibrant red
export function createRedKelpModel(options = {}) {
  const g = buildPlant(
    { leafCount: 7, height: 0.58, spread: 0.16, leafWidth: 0.026, twistScale: 1.8, ...options },
    new THREE.Color(0x2d0808),  // deep maroon base
    new THREE.Color(0xd84040),  // vibrant red tip
  );
  // Slight emissive so red survives the water tint shader
  g.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.emissive = new THREE.Color(0x3a0808); o.material.emissiveIntensity = 0.35; } });
  g.name = 'RedKelp';
  return g;
}

// Amber grass — shorter, denser, wider; warm brown → muted burnt-amber
export function createAmberGrassModel(options = {}) {
  const g = buildPlant(
    { leafCount: 9, height: 0.38, spread: 0.12, leafWidth: 0.038, twistScale: 0.6, ...options },
    new THREE.Color(0x271408),  // dark warm brown base
    new THREE.Color(0xb85520),  // muted burnt-amber tip
  );
  // Slight emissive so amber survives the water tint shader
  g.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.emissive = new THREE.Color(0x2a1004); o.material.emissiveIntensity = 0.30; } });
  g.name = 'AmberGrass';
  return g;
}
