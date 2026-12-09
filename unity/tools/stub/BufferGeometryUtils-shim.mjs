// mergeGeometries for the Unity bakes (three's addons are not vendored): same contract as three r160's
// BufferGeometryUtils.mergeGeometries(geometries, useGroups) for non-interleaved, non-morph geometries. Every geometry
// must share the same attribute names and indexed-ness; indices are offset, attributes concatenated.
import { BufferGeometry, BufferAttribute } from 'three';

export function mergeGeometries(geometries, useGroups = false) {
  const isIndexed = geometries[0].index !== null;
  const names = new Set(Object.keys(geometries[0].attributes));
  const attrs = {}, merged = new BufferGeometry();
  let offset = 0;
  for (const g of geometries) {
    if (isIndexed !== (g.index !== null)) return null;
    if (Object.keys(g.attributes).length !== names.size) return null;
    for (const n of names) {
      const a = g.attributes[n];
      if (!a || a.isInterleavedBufferAttribute) return null;
      (attrs[n] ||= { arrays: [], itemSize: a.itemSize, normalized: a.normalized, ctor: a.array.constructor }).arrays.push(a.array);
    }
    if (useGroups) {
      const count = isIndexed ? g.index.count : g.attributes.position.count;
      merged.addGroup(offset, count, merged.groups.length);
      offset += count;
    }
  }
  if (isIndexed) {
    let vOff = 0; const idx = [];
    for (const g of geometries) { const ia = g.index; for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i) + vOff); vOff += g.attributes.position.count; }
    merged.setIndex(idx);
  }
  for (const n of names) {
    const { arrays, itemSize, normalized, ctor } = attrs[n];
    let len = 0; for (const a of arrays) len += a.length;
    const out = new ctor(len); let o = 0;
    for (const a of arrays) { out.set(a, o); o += a.length; }
    merged.setAttribute(n, new BufferAttribute(out, itemSize, normalized));
  }
  return merged;
}
