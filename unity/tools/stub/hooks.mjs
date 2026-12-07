export async function resolve(spec, ctx, next) {
  if (spec === 'three/addons/objects/Sky.js') return { url: new URL('./vendor/Sky.js', import.meta.url).href, shortCircuit: true };
  if (spec === 'three' || spec.startsWith('three/')) return { url: new URL('./three-stub.mjs', import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
