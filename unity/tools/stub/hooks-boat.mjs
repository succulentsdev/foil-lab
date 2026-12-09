// loader hooks for tools/extract_boat.mjs: three r160 (three-terrain.mjs) plus the BufferGeometryUtils shim
export async function resolve(spec, ctx, next) {
  if (spec === 'three') return { url: new URL('./three-boat.mjs', import.meta.url).href, shortCircuit: true };
  if (spec === 'three/addons/utils/BufferGeometryUtils.js') return { url: new URL('./BufferGeometryUtils-shim.mjs', import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
