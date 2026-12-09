// three for the boat bake (tools/extract_boat.mjs): everything three-terrain.mjs has (three r160's real source), plus the
// few classes boat.js builds that are not vendored (no network to fetch them). The additions below are written to
// r160's algorithms (same vertex order, uvs and winding) but are NOT three's verbatim source; they only build the crew
// torso / vest (CapsuleGeometry), the trapeze rings (TorusGeometry) and the foil pod nacelle (LatheGeometry).
export * from './three-terrain.mjs';
import { BufferGeometry, Float32BufferAttribute } from './three-terrain.mjs';
import { MeshStandardMaterial } from './three-terrain.mjs';
import { Vector3 } from './three-terrain.mjs';

export class TorusGeometry extends BufferGeometry {
  constructor(radius = 1, tube = 0.4, radialSegments = 12, tubularSegments = 48, arc = Math.PI * 2) {
    super(); this.type = 'TorusGeometry';
    radialSegments = Math.floor(radialSegments); tubularSegments = Math.floor(tubularSegments);
    const indices = [], vertices = [], normals = [], uvs = [];
    for (let j = 0; j <= radialSegments; j++) for (let i = 0; i <= tubularSegments; i++) {
      const u = i / tubularSegments * arc, v = j / radialSegments * Math.PI * 2;
      const vx = (radius + tube * Math.cos(v)) * Math.cos(u), vy = (radius + tube * Math.cos(v)) * Math.sin(u), vz = tube * Math.sin(v);
      vertices.push(vx, vy, vz);
      const cx = radius * Math.cos(u), cy = radius * Math.sin(u);
      const n = new Vector3(vx - cx, vy - cy, vz).normalize(); normals.push(n.x, n.y, n.z);
      uvs.push(i / tubularSegments, j / radialSegments);
    }
    for (let j = 1; j <= radialSegments; j++) for (let i = 1; i <= tubularSegments; i++) {
      const a = (tubularSegments + 1) * j + i - 1, b = (tubularSegments + 1) * (j - 1) + i - 1, c = (tubularSegments + 1) * (j - 1) + i, d = (tubularSegments + 1) * j + i;
      indices.push(a, b, d, b, c, d);
    }
    this.setIndex(indices);
    this.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    this.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    this.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  }
}

export class LatheGeometry extends BufferGeometry {
  constructor(points = [{ x: 0, y: -0.5 }, { x: 0.5, y: 0 }, { x: 0, y: 0.5 }], segments = 12, phiStart = 0, phiLength = Math.PI * 2) {
    super(); this.type = 'LatheGeometry';
    segments = Math.floor(segments); phiLength = Math.min(Math.max(phiLength, 0), Math.PI * 2);
    const indices = [], vertices = [], uvs = [], initNormals = [], normals = [];
    const inv = 1 / segments, normal = new Vector3(), curNormal = new Vector3(), prevNormal = new Vector3();
    let dx = 0, dy = 0;
    for (let j = 0; j <= points.length - 1; j++) {
      switch (j) {
        case 0: dx = points[j + 1].x - points[j].x; dy = points[j + 1].y - points[j].y;
          normal.x = dy * 1.0; normal.y = -dx; normal.z = dy * 0.0; prevNormal.copy(normal); normal.normalize(); initNormals.push(normal.x, normal.y, normal.z); break;
        case points.length - 1: initNormals.push(prevNormal.x, prevNormal.y, prevNormal.z); break;
        default: dx = points[j + 1].x - points[j].x; dy = points[j + 1].y - points[j].y;
          normal.x = dy * 1.0; normal.y = -dx; normal.z = dy * 0.0; curNormal.copy(normal);
          normal.x += prevNormal.x; normal.y += prevNormal.y; normal.z += prevNormal.z; normal.normalize();
          initNormals.push(normal.x, normal.y, normal.z); prevNormal.copy(curNormal);
      }
    }
    for (let i = 0; i <= segments; i++) {
      const phi = phiStart + i * inv * phiLength, sin = Math.sin(phi), cos = Math.cos(phi);
      for (let j = 0; j <= points.length - 1; j++) {
        vertices.push(points[j].x * sin, points[j].y, points[j].x * cos);
        uvs.push(i / segments, j / (points.length - 1));
        normals.push(initNormals[3 * j] * sin, initNormals[3 * j + 1], initNormals[3 * j] * cos);
      }
    }
    for (let i = 0; i < segments; i++) for (let j = 0; j < points.length - 1; j++) {
      const base = j + i * points.length, a = base, b = base + points.length, c = base + points.length + 1, d = base + 1;
      indices.push(a, b, d, c, d, b);
    }
    this.setIndex(indices);
    this.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    this.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    this.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  }
}

// r160: a Path of two quarter arcs (getPoints(capSegments): 2 * capSegments + 1 points per arc, duplicates dropped) lathed
export class CapsuleGeometry extends LatheGeometry {
  constructor(radius = 1, length = 1, capSegments = 4, radialSegments = 8) {
    const pts = [], n = capSegments * 2;
    const arc = (cy, a0, a1) => { for (let k = 0; k <= n; k++) { const a = a0 + (k / n) * (a1 - a0), p = { x: radius * Math.cos(a), y: cy + radius * Math.sin(a) }; const l = pts[pts.length - 1]; if (!l || l.x !== p.x || l.y !== p.y) pts.push(p); } };
    arc(-length / 2, Math.PI * 1.5, Math.PI * 2);
    arc(length / 2, 0, Math.PI * 0.5);
    super(pts, radialSegments);
    this.type = 'CapsuleGeometry';
  }
}

export class MeshPhysicalMaterial extends MeshStandardMaterial {
  constructor(p = {}) {
    super(); this.type = 'MeshPhysicalMaterial';
    this.clearcoat = 0; this.clearcoatRoughness = 0; this.ior = 1.5; this.reflectivity = 0.5; this.sheen = 0; this.transmission = 0; this.thickness = 0; this.iridescence = 0; this.specularIntensity = 1; this.envMapIntensity = 1;
    this.setValues(p);
  }
}
export const ShaderChunk = { shadowmap_vertex: '' };
export class Raycaster {}

export class CircleGeometry extends BufferGeometry {
  constructor(radius = 1, segments = 32, thetaStart = 0, thetaLength = Math.PI * 2) {
    super(); this.type = 'CircleGeometry'; segments = Math.max(3, segments);
    const indices = [], vertices = [0, 0, 0], normals = [0, 0, 1], uvs = [0.5, 0.5];
    for (let s = 0, i = 3; s <= segments; s++, i += 3) {
      const t = thetaStart + s / segments * thetaLength, x = radius * Math.cos(t), y = radius * Math.sin(t);
      vertices.push(x, y, 0); normals.push(0, 0, 1); uvs.push((x / radius + 1) / 2, (y / radius + 1) / 2);
    }
    for (let i = 1; i <= segments; i++) indices.push(i, i + 1, 0);
    this.setIndex(indices);
    this.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    this.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    this.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  }
}
