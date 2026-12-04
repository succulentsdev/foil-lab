import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type ProceduralModelOptions = {
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureSize?: number;
  textureAnisotropy?: number;
  qualityPriority?: 'reference-fidelity' | 'balanced';
};

export type ProceduralModelRuntime = {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;
  destructionGroups: Record<string, THREE.Object3D[]>;
};

type SculptMaterialSpec = Record<string, any>;

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function readLayerNumber(value: unknown, keys: string[], fallback: number): number {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      if (typeof record[key] === 'number') return record[key] as number;
    }
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = /^#[0-9a-f]{3}$/i.test(hex)
    ? '#' + hex.slice(1).split('').map((part) => part + part).join('')
    : hex;
  const value = /^#[0-9a-f]{6}$/i.test(normalized) ? Number.parseInt(normalized.slice(1), 16) : 0x8a7a5f;
  return [clampAlbedoChannel((value >> 16) & 255), clampAlbedoChannel((value >> 8) & 255), clampAlbedoChannel(value & 255)];
}

function materialPalette(spec: SculptMaterialSpec): string[] {
  const palette = spec.colorVariation?.palette;
  if (Array.isArray(palette) && palette.length > 0) return palette.filter((value) => typeof value === 'string');
  const secondary = spec.albedo?.secondary;
  const colors = [spec.baseColor ?? spec.color ?? spec.albedo?.dominant, ...(Array.isArray(secondary) ? secondary : [])];
  return colors.filter((value): value is string => typeof value === 'string' && value.startsWith('#'));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampAlbedoChannel(value: number): number {
  return Math.max(30, Math.min(240, Math.round(value)));
}

function clampPbrF0(value: number): number {
  return Math.max(0.02, Math.min(1, value));
}

function clampPbrIor(value: number): number {
  return Math.max(1, Math.min(2.5, value));
}

function clampPbrMetalness(value: number): number {
  return value >= 0.5 ? 1 : 0;
}

function clampedAlbedoColor(spec: SculptMaterialSpec): THREE.Color {
  const source = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  // setStyle with an explicit SRGBColorSpace, NOT the numeric constructor.
  //
  // `new THREE.Color(r, g, b)` treats its arguments as LINEAR working-space components,
  // while an authored `baseColor` hex is sRGB. Feeding one to the other skipped the
  // transfer function and lifted every dark albedo: #2e2a28, authored as a near-black
  // vinyl, rendered at roughly sRGB 0.46 — a mid grey. The error is largest exactly where
  // it matters most, because the transfer curve is steepest near black.
  return new THREE.Color().setStyle(source, THREE.SRGBColorSpace);
}

function smoothCurve(value: number): number {
  return value * value * (3 - 2 * value);
}

function periodicHash(x: number, y: number, seed: number, periodX: number, periodY: number): number {
  const wrappedX = ((x % periodX) + periodX) % periodX;
  const wrappedY = ((y % periodY) + periodY) % periodY;
  let value = Math.imul(wrappedX + seed * 17, 374761393) ^ Math.imul(wrappedY + seed * 31, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, seed: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothCurve(x - x0);
  const ty = smoothCurve(y - y0);
  const a = periodicHash(x0, y0, seed, periodX, periodY);
  const b = periodicHash(x0 + 1, y0, seed, periodX, periodY);
  const c = periodicHash(x0, y0 + 1, seed, periodX, periodY);
  const d = periodicHash(x0 + 1, y0 + 1, seed, periodX, periodY);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, tx), THREE.MathUtils.lerp(c, d, tx), ty);
}

type SurfaceBand = {
  frequency: number;
  amplitude: number;
  stretchX: number;
  stretchY: number;
  ridge: boolean;
};

function surfaceBands(spec: SculptMaterialSpec): SurfaceBand[] {
  const source = Array.isArray(spec.surfaceFrequencyBands) ? spec.surfaceFrequencyBands : [];
  const parsed = source.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const band = item as Record<string, unknown>;
    const frequency = typeof band.frequency === 'number' ? band.frequency : 0;
    const amplitude = typeof band.amplitude === 'number' ? band.amplitude : 0;
    if (frequency <= 0 || amplitude <= 0) return [];
    const stretch = Array.isArray(band.stretch) ? band.stretch : [1, 1];
    const description = `${String(band.pattern ?? '')} ${String(band.role ?? '')}`.toLowerCase();
    return [{
      frequency,
      amplitude,
      stretchX: typeof stretch[0] === 'number' ? Math.max(0.1, stretch[0]) : 1,
      stretchY: typeof stretch[1] === 'number' ? Math.max(0.1, stretch[1]) : 1,
      ridge: /(ridge|groove|grain|fiber|striated|crack)/.test(description),
    }];
  });
  return parsed.length > 0 ? parsed : [
    { frequency: 2, amplitude: 0.42, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 12, amplitude: 0.22, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 56, amplitude: 0.08, stretchX: 1, stretchY: 1, ridge: false },
  ];
}

function sampleSurface(u: number, v: number, bands: SurfaceBand[], seed: number): number {
  let value = 0;
  let weight = 0;
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    const periodX = Math.max(1, Math.round(band.frequency * band.stretchX));
    const periodY = Math.max(1, Math.round(band.frequency * band.stretchY));
    let sample = periodicValueNoise(u, v, seed + index * 1013, periodX, periodY);
    if (band.ridge) sample = 1 - Math.abs(sample * 2 - 1);
    value += sample * band.amplitude;
    weight += band.amplitude;
  }
  return weight > 0 ? clamp01(value / weight) : 0.5;
}

function mixPalette(colors: [number, number, number][], value: number): [number, number, number] {
  if (colors.length === 1) return colors[0];
  const scaled = clamp01(value) * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const a = colors[index];
  const b = colors[index + 1];
  return [
    Math.round(THREE.MathUtils.lerp(a[0], b[0], mix)),
    Math.round(THREE.MathUtils.lerp(a[1], b[1], mix)),
    Math.round(THREE.MathUtils.lerp(a[2], b[2], mix)),
  ];
}

type ColorGradientStop = { offset: number; color: string };
type ColorGradientSpec = {
  type: 'linear' | 'radial';
  axis: [number, number];
  stops: ColorGradientStop[];
};

function parseRgba(value: string): [number, number, number] {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
  if (!match) return [138, 122, 95];
  return [clampAlbedoChannel(Number(match[1])), clampAlbedoChannel(Number(match[2])), clampAlbedoChannel(Number(match[3]))];
}

// Analytical per-pixel gradient sample. The extraction schema's colorGradient carries
// exact rgba(...) stop colors (see extract_part_color_recipe.py), so this samples the
// same trend directly in JS math rather than round-tripping through a Canvas 2D
// createLinearGradient/createRadialGradient object — same visual result, and it composes
// directly with the existing noise/height-correlated colorVariation blend below.
function sampleColorGradient(gradient: ColorGradientSpec, u: number, v: number): [number, number, number] {
  const stops = gradient.stops.length >= 2 ? gradient.stops : [{ offset: 0, color: 'rgba(138,122,95,1)' }, { offset: 1, color: 'rgba(138,122,95,1)' }];
  let t: number;
  if (gradient.type === 'radial') {
    const [cx, cy] = gradient.axis;
    const dx = u - cx;
    const dy = v - cy;
    const maxRadius = Math.max(0.001, Math.hypot(Math.max(cx, 1 - cx), Math.max(cy, 1 - cy)));
    t = clamp01(Math.hypot(dx, dy) / maxRadius);
  } else {
    const [ax, ay] = gradient.axis;
    const projection = (u - 0.5) * ax + (v - 0.5) * ay;
    const maxProjection = 0.5 * (Math.abs(ax) + Math.abs(ay)) || 0.5;
    t = clamp01(projection / maxProjection + 0.5);
  }
  const scaled = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.max(0, Math.floor(scaled)));
  const mix = scaled - index;
  const a = parseRgba(stops[index].color);
  const b = parseRgba(stops[index + 1].color);
  return [
    THREE.MathUtils.lerp(a[0], b[0], mix),
    THREE.MathUtils.lerp(a[1], b[1], mix),
    THREE.MathUtils.lerp(a[2], b[2], mix),
  ];
}

function writePixel(data: Uint8ClampedArray, offset: number, red: number, green: number, blue: number): void {
  data[offset] = Math.max(0, Math.min(255, Math.round(red)));
  data[offset + 1] = Math.max(0, Math.min(255, Math.round(green)));
  data[offset + 2] = Math.max(0, Math.min(255, Math.round(blue)));
  data[offset + 3] = 255;
}

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function createMapTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [2, 2];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 2,
    typeof repeat[1] === 'number' ? repeat[1] : 2,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

type ProceduralTextureSet = {
  albedo: THREE.Texture;
  roughness: THREE.Texture;
  height: THREE.Texture;
  normal: THREE.Texture;
  ao: THREE.Texture;
  source: 'reference-pixel-extraction' | 'procedural';
};

function referenceMapUrl(spec: SculptMaterialSpec, channel: string): string | null {
  const reference = spec.referencePbr;
  if (!reference || typeof reference !== 'object') return null;
  if (reference.usable === false) return null;
  const confidence = typeof reference.confidence === 'number'
    ? reference.confidence
    : (typeof reference.estimatedFidelity === 'number' ? reference.estimatedFidelity : 0);
  const threshold = typeof reference.targetThreshold === 'number' ? reference.targetThreshold : 0.7;
  if (confidence < threshold) return null;
  const maps = reference.maps;
  if (!maps || typeof maps !== 'object') return null;
  const map = (maps as Record<string, unknown>)[channel];
  if (!map || typeof map !== 'object') return null;
  const record = map as Record<string, unknown>;
  const url = typeof record.url === 'string' && record.url.trim() ? record.url : record.path;
  return typeof url === 'string' && url.trim() ? url : null;
}

function createLoadedMapTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.Texture {
  const texture = new THREE.TextureLoader().load(url);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [1, 1];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 1,
    typeof repeat[1] === 'number' ? repeat[1] : 1,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

function makeReferenceTextureSet(spec: SculptMaterialSpec, options: ProceduralModelOptions): ProceduralTextureSet | null {
  const albedo = referenceMapUrl(spec, 'albedo');
  const roughness = referenceMapUrl(spec, 'roughness');
  const height = referenceMapUrl(spec, 'height');
  const normal = referenceMapUrl(spec, 'normal');
  const ao = referenceMapUrl(spec, 'ao');
  if (!albedo || !roughness || !height || !normal || !ao) return null;
  return {
    albedo: createLoadedMapTexture(albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createLoadedMapTexture(roughness, THREE.NoColorSpace, spec, options),
    height: createLoadedMapTexture(height, THREE.NoColorSpace, spec, options),
    normal: createLoadedMapTexture(normal, THREE.NoColorSpace, spec, options),
    ao: createLoadedMapTexture(ao, THREE.NoColorSpace, spec, options),
    source: 'reference-pixel-extraction',
  };
}

function makeProceduralTextureSet(
  id: string,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): ProceduralTextureSet | null {
  if (typeof document === 'undefined') return null;
  const qualityFirst = (options.qualityPriority ?? 'reference-fidelity') === 'reference-fidelity';
  const requested = options.textureSize ?? spec.textureResolution;
  const requestedSize = typeof requested === 'number' && Number.isFinite(requested)
    ? requested
    : (qualityFirst ? 1024 : 512);
  const size = Math.max(256, Math.min(2048, 2 ** Math.round(Math.log2(requestedSize))));
  const canvases = {
    albedo: makeCanvas(size),
    roughness: makeCanvas(size),
    height: makeCanvas(size),
    normal: makeCanvas(size),
    ao: makeCanvas(size),
  };
  const contexts = {
    albedo: canvases.albedo.getContext('2d'),
    roughness: canvases.roughness.getContext('2d'),
    height: canvases.height.getContext('2d'),
    normal: canvases.normal.getContext('2d'),
    ao: canvases.ao.getContext('2d'),
  };
  if (!contexts.albedo || !contexts.roughness || !contexts.height || !contexts.normal || !contexts.ao) return null;
  const images = {
    albedo: contexts.albedo.createImageData(size, size),
    roughness: contexts.roughness.createImageData(size, size),
    height: contexts.height.createImageData(size, size),
    normal: contexts.normal.createImageData(size, size),
    ao: contexts.ao.createImageData(size, size),
  };
  const seed = hashString(id);
  const bands = surfaceBands(spec);
  const heightField = new Float32Array(size * size);
  const roughnessField = new Float32Array(size * size);
  const palette = materialPalette(spec);
  const fallback = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  const colors = (palette.length >= 2 ? palette : [fallback, '#6E614B', '#A08F70']).map(hexToRgb);
  const baseRoughness = clamp01(readLayerNumber(spec.roughness, ['base'], 0.76));
  const roughnessVariation = clamp01(readLayerNumber(spec.roughness, ['variation'], 0.18));
  const colorAmplitude = clamp01(readLayerNumber(spec.colorVariation, ['amplitude', 'variation'], 0.18));
  const heightCorrelation = clamp01(readLayerNumber(spec.colorVariation, ['heightCorrelation'], 0.3));
  const colorGradient: ColorGradientSpec | undefined = spec.colorGradient;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const index = y * size + x;
      const height = sampleSurface(u, v, bands, seed + 101);
      const roughNoise = sampleSurface(u, v, bands, seed + 7001);
      const colorNoise = sampleSurface(u, v, bands, seed + 15013);
      heightField[index] = height;
      roughnessField[index] = clamp01(baseRoughness + (roughNoise - 0.5) * roughnessVariation * 2);
      let color: [number, number, number];
      if (colorGradient) {
        // Evidence-derived spatial gradient (Plan 1.3 Workstream C) takes priority
        // over the noise-based palette blend below — it is a measured trend, not a guess.
        color = sampleColorGradient(colorGradient, u, v);
      } else {
        const paletteValue = clamp01(
          0.5 + (colorNoise - 0.5) * colorAmplitude * 2 + (height - 0.5) * heightCorrelation
        );
        color = mixPalette(colors, paletteValue);
      }
      writePixel(images.albedo.data, index * 4, color[0], color[1], color[2]);
    }
  }
  const normalStrength = Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35));
  const aoStrength = clamp01(readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35));
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const index = y * size + x;
      const center = heightField[index];
      const dx = (heightField[y * size + right] - heightField[y * size + left]) * normalStrength * 6;
      const dy = (heightField[down + x] - heightField[up + x]) * normalStrength * 6;
      const inverseLength = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const normalX = -dx * inverseLength;
      const normalY = -dy * inverseLength;
      const normalZ = inverseLength;
      const neighborAverage = (
        heightField[y * size + left] + heightField[y * size + right]
        + heightField[up + x] + heightField[down + x]
      ) * 0.25;
      const cavity = Math.max(0, neighborAverage - center);
      const ao = clamp01(1 - aoStrength * (cavity * 12 + (1 - center) * 0.16));
      const offset = index * 4;
      const heightByte = center * 255;
      const roughnessByte = roughnessField[index] * 255;
      writePixel(images.height.data, offset, heightByte, heightByte, heightByte);
      writePixel(images.roughness.data, offset, roughnessByte, roughnessByte, roughnessByte);
      writePixel(
        images.normal.data, offset,
        (normalX * 0.5 + 0.5) * 255,
        (normalY * 0.5 + 0.5) * 255,
        (normalZ * 0.5 + 0.5) * 255,
      );
      writePixel(images.ao.data, offset, ao * 255, ao * 255, ao * 255);
    }
  }
  contexts.albedo.putImageData(images.albedo, 0, 0);
  contexts.roughness.putImageData(images.roughness, 0, 0);
  contexts.height.putImageData(images.height, 0, 0);
  contexts.normal.putImageData(images.normal, 0, 0);
  contexts.ao.putImageData(images.ao, 0, 0);
  return {
    albedo: createMapTexture(canvases.albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createMapTexture(canvases.roughness, THREE.NoColorSpace, spec, options),
    height: createMapTexture(canvases.height, THREE.NoColorSpace, spec, options),
    normal: createMapTexture(canvases.normal, THREE.NoColorSpace, spec, options),
    ao: createMapTexture(canvases.ao, THREE.NoColorSpace, spec, options),
    source: 'procedural',
  };
}

function createSculptMaterial(id: string, spec: SculptMaterialSpec, options: ProceduralModelOptions, denseComponent = false): THREE.MeshPhysicalMaterial {
  // A material that declares -- with evidence -- that its subject carries no texture
  // detail gets NO texture set. Synthesising one anyway is not a harmless default: the
  // branch below then forces color to white and roughness to 1 and reads both from the
  // generated maps, so the authored albedo and the reference-derived roughness are both
  // discarded, and the model gains mottling the reference does not have. Measured on the
  // tuxedo cat, whose black fur rendered as speckled grey-and-white from a palette that
  // only ever described two flat regions.
  const textureless = (spec.textureless as { declared?: boolean } | undefined)?.declared === true;
  const textures = textureless
    ? null
    : makeReferenceTextureSet(spec, options) ?? makeProceduralTextureSet(id, spec, options);
  const material = new THREE.MeshPhysicalMaterial({
    color: textures ? 0xffffff : clampedAlbedoColor(spec),
    roughness: textures ? 1 : clamp01(readLayerNumber(spec.roughness, ['base'], 0.76)),
    metalness: clampPbrMetalness(readLayerNumber(spec.metalness, ['base'], 0.0)),
    clearcoat: clamp01(readLayerNumber(spec.clearcoat, ['base', 'amount'], 0)),
    clearcoatRoughness: clamp01(readLayerNumber(spec.clearcoatRoughness, ['base'], 0.25)),
    transmission: clamp01(readLayerNumber(spec.transmission, ['base', 'amount'], 0)),
    ior: clampPbrIor(readLayerNumber(spec.ior, ['base', 'value'], 1.5)),
    thickness: Math.max(0, readLayerNumber(spec.thickness, ['base', 'amount'], 0)),
    attenuationDistance: Math.max(0.001, readLayerNumber(spec.attenuationDistance, ['base', 'value'], Infinity)),
    attenuationColor: new THREE.Color(typeof spec.attenuationColor === 'string' ? spec.attenuationColor : '#ffffff'),
    sheen: clamp01(readLayerNumber(spec.sheen, ['base', 'amount'], 0)),
    sheenColor: new THREE.Color(typeof spec.sheenColor === 'string' ? spec.sheenColor : '#ffffff'),
    sheenRoughness: clamp01(readLayerNumber(spec.sheenRoughness, ['base'], 1.0)),
    iridescence: clamp01(readLayerNumber(spec.iridescence, ['base', 'amount'], 0)),
    iridescenceIOR: clampPbrIor(readLayerNumber(spec.iridescenceIOR, ['base', 'value'], 1.3)),
    anisotropy: clamp01(readLayerNumber(spec.anisotropy, ['base', 'amount'], 0)),
    anisotropyRotation: readLayerNumber(spec.anisotropy, ['rotation'], 0),
    specularIntensity: clampPbrF0(readLayerNumber(spec.specularF0 ?? spec.f0 ?? spec.specularIntensity, ['base', 'value'], 1.0)),
    specularColor: new THREE.Color(typeof spec.specularColor === 'string' ? spec.specularColor : '#ffffff'),
    emissive: new THREE.Color(typeof spec.emissive === 'string' ? spec.emissive : '#000000'),
    emissiveIntensity: Math.max(0, readLayerNumber(spec.emissiveIntensity, ['base'], 1.0)),
    opacity: clamp01(readLayerNumber(spec.opacity, ['base'], 1)),
    transparent: readLayerNumber(spec.transmission, ['base', 'amount'], 0) > 0 || readLayerNumber(spec.opacity, ['base'], 1) < 1,
    alphaTest: Math.max(0, readLayerNumber(spec.alpha, ['cutoff', 'alphaTest'], 0)),
    wireframe: options.wireframe ?? false,
    side: spec.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: spec.flatShading === true,
  });
  if (textures) {
    material.map = textures.albedo;
    material.roughnessMap = textures.roughness;
    material.normalMap = textures.normal;
    material.normalScale.setScalar(Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35)));
    material.aoMap = textures.ao;
    material.aoMap.channel = 0;
    material.aoMapIntensity = readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35);
    const denseMesh = denseComponent || spec.denseMesh === true || spec.geometryDensity === 'dense' || spec.topologyClass === 'dense';
    const bumpScale = Math.max(0, readLayerNumber(spec.bump, ['amplitude', 'strength'], 0));
    const effectiveBumpScale = denseMesh ? Math.max(0.05, bumpScale) : bumpScale;
    if (effectiveBumpScale > 0) {
      material.bumpMap = textures.height;
      material.bumpScale = effectiveBumpScale;
    }
    const displacementScale = Math.max(0, readLayerNumber(spec.displacement, ['amplitude', 'strength'], 0));
    const effectiveDisplacementScale = denseMesh ? Math.max(0.005, displacementScale) : displacementScale;
    if (effectiveDisplacementScale > 0) {
      material.displacementMap = textures.height;
      material.displacementScale = effectiveDisplacementScale;
      material.displacementBias = -effectiveDisplacementScale * 0.5;
    }
  }
  material.envMapIntensity = readLayerNumber(spec, ['envMapIntensity'], 0.8);
  material.userData.sculptMaterial = spec;
  material.userData.proceduralMapsIndependent = true;
  material.userData.pbrConstraints = { albedoRange: [30, 240], binaryMetalness: true, f0Range: [0.02, 1], iorRange: [1, 2.5] };
  material.userData.pbrTextureSource = textures?.source ?? 'flat-fallback';
  material.userData.referencePbr = spec.referencePbr ?? null;
  material.userData.referenceMaterialId = spec.referenceMaterialId ?? spec.materialReference?.profileId ?? null;
  material.userData.materialEvidence = spec.materialEvidence ?? null;
  material.userData.validationViews = spec.materialReference?.validationViews ?? [];
  material.needsUpdate = true;
  return material;
}

type AttachmentEndpoint = {
  start: THREE.Vector3;
  midpoint: THREE.Vector3;
  quaternion: THREE.Quaternion;
  length: number;
  baseRadius: number;
  endRadius: number;
};

function readVector3(value: unknown, fallback: [number, number, number]): THREE.Vector3 {
  if (Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === 'number')) {
    return new THREE.Vector3(value[0], value[1], value[2]);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function makeAttachmentEndpoint(attachment: unknown): AttachmentEndpoint | null {
  if (!attachment || typeof attachment !== 'object') return null;
  const record = attachment as Record<string, unknown>;
  const start = readVector3(record.localStart, [0, 0, 0]);
  const end = readVector3(record.localEnd, [0, 1, 0]);
  const delta = end.clone().sub(start);
  const length = delta.length();
  if (length <= 0.0001) return null;
  const direction = delta.clone().normalize();
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const baseRadius = Math.max(0.005, readNumber(record.baseRadius, 0.06));
  const endRadius = Math.max(0.003, readNumber(record.endRadius, baseRadius * 0.55));
  return {
    start,
    midpoint: delta.multiplyScalar(0.5),
    quaternion,
    length,
    baseRadius,
    endRadius,
  };
}

// Generated from ObjectSculptSpec target: pinetree_small
// Sculpt build pass: blockout
// This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes.
export function createPinetreeSmallModel(options: ProceduralModelOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = "pinetree_small";
  root.userData.reconstructionEvidence = {"itemFamily": null, "subtype": null, "componentAdapter": null, "route": null, "exactnessTier": null, "referenceCamera": {"solved": false, "fovDegrees": 40.0, "aspect": 1.0, "orientation": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}, "positionHint": [0.0, 0.0, 3.0], "note": "For likeness work, solve the reference camera (forge/stage1_intake/solve_camera_pose.py) so the review render aligns with the photo and the reference can be projected. Confirm by overlay review."}, "approximationNotes": []};
  root.userData.materialPipeline = {};
  root.userData.materialReferenceRegistry = null;

  const materialMap: Record<string, THREE.Material> = {};
  materialMap["mat-canopy"] = createSculptMaterial(
    "mat-canopy",
    {"id": "mat-canopy", "name": "Canopy foliage (flat Lambert green)", "type": "flat-lambert", "shaderModel": "MeshLambertMaterial", "baseColor": "#5b7a42", "color": "#5b7a42", "albedo": {"dominant": "#5b7a42", "secondary": ["#4a6a35", "#6b8c50"], "samplingNotes": "Mid-desaturated forest green; lighter on sun-facing facets due to flat-shading normals catching directional light"}, "colorVariation": {"palette": ["#5b7a42", "#4a6a35", "#6b8c50"], "pattern": "flat", "amplitude": 0, "heightCorrelation": 0}, "roughness": {"base": 0.9, "variation": 0.05, "map": "flat-shading-per-face-normal-differentiates-faces-via-directional-light", "localResponse": "flat-shading creates ~5% effective roughness variation across faces as directional light hits per-face geometry normals at different angles"}, "metalness": {"base": 0, "variation": 0}, "ambientOcclusion": {"cavityStrength": 0, "contactShadowBias": 0, "notes": "No AO — flat shaded"}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#000000"}, "localOverrides": [{"id": "canopy-albedo", "region": "all-foliage-faces", "albedo": "#5b7a42", "roughness": 0.9, "metalness": 0, "notes": "Flat single color; flat-shading differentiates faces via geometry normals catching directional light"}], "shaderNotes": ["Use MeshLambertMaterial with flatShading:true; side:THREE.DoubleSide for proper flat shading on cone faces; no texture maps needed"], "notes": "Observed: mid-desaturated forest green, hue ~125-130 deg, value ~0.45, saturation ~0.32. Single-color flat Lambert.", "textureless": {"declared": true, "evidence": ["Single-view reference confirms uniform flat color — no grain, print, pores, or surface microstructure visible at any resolution", "Low-poly flat-shaded game asset style — per-face normals are geometry-driven, not texture-driven", "MeshLambertMaterial with flatShading:true; identity is defined by silhouette + tier proportions + flat color boundaries, not texture detail"]}, "doubleSided": true},
    options
  );
  materialMap["mat-trunk"] = createSculptMaterial(
    "mat-trunk",
    {"id": "mat-trunk", "name": "Trunk bark (flat Lambert maroon)", "type": "flat-lambert", "shaderModel": "MeshLambertMaterial", "baseColor": "#3d2016", "color": "#3d2016", "albedo": {"dominant": "#3d2016", "secondary": [], "samplingNotes": "Dark reddish-maroon; hue ~15 deg, value ~0.17, saturation ~0.4"}, "colorVariation": {"palette": ["#3d2016"], "pattern": "flat", "amplitude": 0, "heightCorrelation": 0}, "roughness": {"base": 0.9, "variation": 0.05, "map": "flat-shading-per-face-normal-differentiates-faces-via-directional-light", "localResponse": "flat-shading creates ~5% effective roughness variation across faces as directional light hits per-face geometry normals at different angles"}, "metalness": {"base": 0, "variation": 0}, "ambientOcclusion": {"cavityStrength": 0, "contactShadowBias": 0, "notes": "No AO"}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#000000"}, "localOverrides": [], "shaderNotes": ["Use MeshLambertMaterial with flatShading:true; dark maroon single color"], "notes": "Observed: dark reddish-maroon, hue ~15 deg, value ~0.17, saturation ~0.4.", "textureless": {"declared": true, "evidence": ["Single-view reference confirms uniform flat color — no grain, print, pores, or surface microstructure visible at any resolution", "Low-poly flat-shaded game asset style — per-face normals are geometry-driven, not texture-driven", "MeshLambertMaterial with flatShading:true; identity is defined by silhouette + tier proportions + flat color boundaries, not texture detail"]}},
    options
  );

  const nodes: Record<string, THREE.Object3D> = { root };
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  const endpoint_root_0 = makeAttachmentEndpoint(null);
  const node_root_0 = new THREE.Group();
  node_root_0.name = "pinetree_small__pivot";
  node_root_0.scale.set(1, 1, 1);
  if (endpoint_root_0) {
    node_root_0.position.copy(endpoint_root_0.start);
    node_root_0.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_root_0.position.set(0.0, 0.0, 0.0);
    node_root_0.rotation.set(0.0, 0.0, 0.0);
  }
  node_root_0.userData.sculptComponent = {"id": "root", "name": "pinetree_small", "level": "macro", "role": "body", "importance": 1, "confidence": 0.95, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "Pivot-only group; children: canopy, trunk. No mesh at root level.", "geometryDescriptor": {"topologyIntent": "pivot-only group node — no mesh geometry", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "none"}, "parent": null, "attachment": null, "dimensions": {"width": 1, "height": 4, "depth": 1, "units": "relative", "confidence": 0.85}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.95}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [{"id": "ground-socket", "localPosition": [0, 0, 0], "normal": [0, -1, 0], "type": "placement"}], "collider": {"type": "capsule", "offset": [0, 2, 0], "scale": [0.5, 2, 0.5], "isTrigger": false, "notes": "Capsule centered at mid-canopy height"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_root_0.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.95}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [{"id": "ground-socket", "localPosition": [0, 0, 0], "normal": [0, -1, 0], "type": "placement"}], "collider": {"type": "capsule", "offset": [0, 2, 0], "scale": [0.5, 2, 0.5], "isTrigger": false, "notes": "Capsule centered at mid-canopy height"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "mat-canopy"}};
  (nodes["root"] ?? root).add(node_root_0);
  nodes["root"] = node_root_0;
  const mesh_root_0Geometry = endpoint_root_0
    ? new THREE.CylinderGeometry(endpoint_root_0.endRadius, endpoint_root_0.baseRadius, endpoint_root_0.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_root_0) {
    mesh_root_0Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_root_0 = new THREE.Mesh(
    mesh_root_0Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_root_0.name = "pinetree_small";
  if (endpoint_root_0) {
    mesh_root_0.position.copy(endpoint_root_0.midpoint);
    mesh_root_0.quaternion.copy(endpoint_root_0.quaternion);
  }
  mesh_root_0.castShadow = options.castShadow ?? true;
  mesh_root_0.receiveShadow = options.receiveShadow ?? true;
  mesh_root_0.userData.sculptComponent = {"id": "root", "name": "pinetree_small", "level": "macro", "role": "body", "importance": 1, "confidence": 0.95, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "Pivot-only group; children: canopy, trunk. No mesh at root level.", "geometryDescriptor": {"topologyIntent": "pivot-only group node — no mesh geometry", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "none"}, "parent": null, "attachment": null, "dimensions": {"width": 1, "height": 4, "depth": 1, "units": "relative", "confidence": 0.85}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.95}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [{"id": "ground-socket", "localPosition": [0, 0, 0], "normal": [0, -1, 0], "type": "placement"}], "collider": {"type": "capsule", "offset": [0, 2, 0], "scale": [0.5, 2, 0.5], "isTrigger": false, "notes": "Capsule centered at mid-canopy height"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_root_0.add(mesh_root_0);
  meshes["root"] = mesh_root_0;
  colliders["root"] = {"type": "capsule", "offset": [0, 2, 0], "scale": [0.5, 2, 0.5], "isTrigger": false, "notes": "Capsule centered at mid-canopy height"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_root_0);
  const socket_root_ground_socket_0 = new THREE.Object3D();
  socket_root_ground_socket_0.name = "ground-socket";
  socket_root_ground_socket_0.position.set(0.0, 0.0, 0.0);
  socket_root_ground_socket_0.rotation.set(0, 0, 0);
  socket_root_ground_socket_0.userData.socket = {"id": "ground-socket", "localPosition": [0, 0, 0], "normal": [0, -1, 0], "type": "placement"};
  node_root_0.add(socket_root_ground_socket_0);
  sockets["root:ground-socket"] = socket_root_ground_socket_0;

  const endpoint_canopy_1 = makeAttachmentEndpoint(null);
  const node_canopy_1 = new THREE.Group();
  node_canopy_1.name = "Canopy foliage group__pivot";
  node_canopy_1.scale.set(1, 1, 1);
  if (endpoint_canopy_1) {
    node_canopy_1.position.copy(endpoint_canopy_1.start);
    node_canopy_1.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_canopy_1.position.set(0.0, 0.0, 0.0);
    node_canopy_1.rotation.set(0.0, 0.0, 0.0);
  }
  node_canopy_1.userData.sculptComponent = {"id": "canopy", "name": "Canopy foliage group", "level": "macro", "role": "body", "importance": 1, "confidence": 0.95, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "Parent group for all 6 foliage tier cone meshes.", "geometryDescriptor": {"topologyIntent": "group holding 6 stacked ConeGeometry tier meshes", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "none"}, "parent": "root", "attachment": {"parentSocket": "root", "contactType": "embed", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.15, 0], "localEnd": [0, 4, 0]}, "dimensions": {"width": 1, "height": 3.7, "depth": 1, "units": "relative", "confidence": 0.85}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "body", "pivot": {"mode": "base-center", "localPosition": [0, 0.15, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Collider on root"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "canopy", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "foliage-tier-facets", "kind": "planar-facet-cluster", "description": "Each tier is ConeGeometry with 7 radial segments and flatShading:true; wedge facets angled outward-downward at ~30deg", "evidenceRef": "full-object"}, {"id": "foliage-tier-gap", "kind": "concave-gap", "description": "5% vertical gap between consecutive tiers creates shadow pocket; each tier slightly overlaps tier above", "evidenceRef": "full-object"}, {"id": "foliage-tier-apex", "kind": "geometric-cluster", "description": "Apex tier is smallest cone, tight cluster of 7 angular facets; radius ~0.08", "evidenceRef": "full-object"}], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": "Flat-shaded — no normal maps needed; shading comes from per-face geometry normals"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_canopy_1.userData.actionProfile = {"animationRole": "body", "pivot": {"mode": "base-center", "localPosition": [0, 0.15, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Collider on root"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "canopy", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "mat-canopy"}};
  (nodes["root"] ?? root).add(node_canopy_1);
  nodes["canopy"] = node_canopy_1;
  const mesh_canopy_1Geometry = endpoint_canopy_1
    ? new THREE.CylinderGeometry(endpoint_canopy_1.endRadius, endpoint_canopy_1.baseRadius, endpoint_canopy_1.length, 8, 4)
    : new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
  if (!endpoint_canopy_1) {
    mesh_canopy_1Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_canopy_1 = new THREE.Mesh(
    mesh_canopy_1Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_canopy_1.name = "Canopy foliage group";
  if (endpoint_canopy_1) {
    mesh_canopy_1.position.copy(endpoint_canopy_1.midpoint);
    mesh_canopy_1.quaternion.copy(endpoint_canopy_1.quaternion);
  }
  mesh_canopy_1.castShadow = options.castShadow ?? true;
  mesh_canopy_1.receiveShadow = options.receiveShadow ?? true;
  mesh_canopy_1.userData.sculptComponent = {"id": "canopy", "name": "Canopy foliage group", "level": "macro", "role": "body", "importance": 1, "confidence": 0.95, "primitive": "box", "topologyClass": "assembled-solid", "topologyRationale": "Parent group for all 6 foliage tier cone meshes.", "geometryDescriptor": {"topologyIntent": "group holding 6 stacked ConeGeometry tier meshes", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "none"}, "parent": "root", "attachment": {"parentSocket": "root", "contactType": "embed", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.15, 0], "localEnd": [0, 4, 0]}, "dimensions": {"width": 1, "height": 3.7, "depth": 1, "units": "relative", "confidence": 0.85}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "body", "pivot": {"mode": "base-center", "localPosition": [0, 0.15, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Collider on root"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "canopy", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "foliage-tier-facets", "kind": "planar-facet-cluster", "description": "Each tier is ConeGeometry with 7 radial segments and flatShading:true; wedge facets angled outward-downward at ~30deg", "evidenceRef": "full-object"}, {"id": "foliage-tier-gap", "kind": "concave-gap", "description": "5% vertical gap between consecutive tiers creates shadow pocket; each tier slightly overlaps tier above", "evidenceRef": "full-object"}, {"id": "foliage-tier-apex", "kind": "geometric-cluster", "description": "Apex tier is smallest cone, tight cluster of 7 angular facets; radius ~0.08", "evidenceRef": "full-object"}], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": "Flat-shaded — no normal maps needed; shading comes from per-face geometry normals"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_canopy_1.add(mesh_canopy_1);
  meshes["canopy"] = mesh_canopy_1;
  colliders["canopy"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Collider on root"};
  destructionGroups["canopy"] ??= [];
  destructionGroups["canopy"].push(node_canopy_1);

  const attachment_tier_1_2 = {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 3.65, 0], "localEnd": [0, 4, 0]};
  const endpoint_tier_1_2 = makeAttachmentEndpoint(attachment_tier_1_2);
  const node_tier_1_2 = new THREE.Group();
  node_tier_1_2.name = "Foliage tier 1 (apex)__pivot";
  node_tier_1_2.scale.set(1, 1, 1);
  if (endpoint_tier_1_2) {
    node_tier_1_2.position.copy(endpoint_tier_1_2.start);
    node_tier_1_2.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_tier_1_2.position.set(0.0, 3.65, 0.0);
    node_tier_1_2.rotation.set(0.0, 0.0, 0.0);
  }
  node_tier_1_2.userData.sculptComponent = {"id": "tier-1", "name": "Foliage tier 1 (apex)", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.8, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true. Topmost tier — smallest radius.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.08, h=0.35, segments=7, openEnded=false, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 3.65, 0], "localEnd": [0, 4, 0]}, "dimensions": {"width": 0.16, "height": 0.35, "depth": 0.16, "units": "relative-to-tree-height", "confidence": 0.75}, "transform": {"position": [0, 3.65, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-top", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_1_2.userData.actionProfile = {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-top", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}};
  (nodes["canopy"] ?? root).add(node_tier_1_2);
  nodes["tier-1"] = node_tier_1_2;
  const mesh_tier_1_2Geometry = endpoint_tier_1_2
    ? new THREE.CylinderGeometry(endpoint_tier_1_2.endRadius, endpoint_tier_1_2.baseRadius, endpoint_tier_1_2.length, 8, 4)
    : new THREE.ConeGeometry(0.5, 1, 10, 1);
  if (!endpoint_tier_1_2) {
    mesh_tier_1_2Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_tier_1_2 = new THREE.Mesh(
    mesh_tier_1_2Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_tier_1_2.name = "Foliage tier 1 (apex)";
  if (endpoint_tier_1_2) {
    mesh_tier_1_2.position.copy(endpoint_tier_1_2.midpoint);
    mesh_tier_1_2.quaternion.copy(endpoint_tier_1_2.quaternion);
  }
  mesh_tier_1_2.castShadow = options.castShadow ?? true;
  mesh_tier_1_2.receiveShadow = options.receiveShadow ?? true;
  mesh_tier_1_2.userData.sculptComponent = {"id": "tier-1", "name": "Foliage tier 1 (apex)", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.8, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true. Topmost tier — smallest radius.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.08, h=0.35, segments=7, openEnded=false, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 3.65, 0], "localEnd": [0, 4, 0]}, "dimensions": {"width": 0.16, "height": 0.35, "depth": 0.16, "units": "relative-to-tree-height", "confidence": 0.75}, "transform": {"position": [0, 3.65, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-top", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_1_2.add(mesh_tier_1_2);
  meshes["tier-1"] = mesh_tier_1_2;
  colliders["tier-1"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""};
  destructionGroups["canopy-top"] ??= [];
  destructionGroups["canopy-top"].push(node_tier_1_2);

  const attachment_tier_2_3 = {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 3, 0], "localEnd": [0, 3.42, 0]};
  const endpoint_tier_2_3 = makeAttachmentEndpoint(attachment_tier_2_3);
  const node_tier_2_3 = new THREE.Group();
  node_tier_2_3.name = "Foliage tier 2__pivot";
  node_tier_2_3.scale.set(1, 1, 1);
  if (endpoint_tier_2_3) {
    node_tier_2_3.position.copy(endpoint_tier_2_3.start);
    node_tier_2_3.rotation.set(0.0, 0.37, 0.0);
  } else {
    node_tier_2_3.position.set(0.0, 3.0, 0.0);
    node_tier_2_3.rotation.set(0.0, 0.37, 0.0);
  }
  node_tier_2_3.userData.sculptComponent = {"id": "tier-2", "name": "Foliage tier 2", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.16, h=0.42, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 3, 0], "localEnd": [0, 3.42, 0]}, "dimensions": {"width": 0.32, "height": 0.42, "depth": 0.32, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 3, 0], "rotation": [0, 0.37, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-upper", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_2_3.userData.actionProfile = {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-upper", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}};
  (nodes["canopy"] ?? root).add(node_tier_2_3);
  nodes["tier-2"] = node_tier_2_3;
  const mesh_tier_2_3Geometry = endpoint_tier_2_3
    ? new THREE.CylinderGeometry(endpoint_tier_2_3.endRadius, endpoint_tier_2_3.baseRadius, endpoint_tier_2_3.length, 8, 4)
    : new THREE.ConeGeometry(0.5, 1, 10, 1);
  if (!endpoint_tier_2_3) {
    mesh_tier_2_3Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_tier_2_3 = new THREE.Mesh(
    mesh_tier_2_3Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_tier_2_3.name = "Foliage tier 2";
  if (endpoint_tier_2_3) {
    mesh_tier_2_3.position.copy(endpoint_tier_2_3.midpoint);
    mesh_tier_2_3.quaternion.copy(endpoint_tier_2_3.quaternion);
  }
  mesh_tier_2_3.castShadow = options.castShadow ?? true;
  mesh_tier_2_3.receiveShadow = options.receiveShadow ?? true;
  mesh_tier_2_3.userData.sculptComponent = {"id": "tier-2", "name": "Foliage tier 2", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.16, h=0.42, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 3, 0], "localEnd": [0, 3.42, 0]}, "dimensions": {"width": 0.32, "height": 0.42, "depth": 0.32, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 3, 0], "rotation": [0, 0.37, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-upper", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_2_3.add(mesh_tier_2_3);
  meshes["tier-2"] = mesh_tier_2_3;
  colliders["tier-2"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""};
  destructionGroups["canopy-upper"] ??= [];
  destructionGroups["canopy-upper"].push(node_tier_2_3);

  const attachment_tier_3_4 = {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 2.25, 0], "localEnd": [0, 2.75, 0]};
  const endpoint_tier_3_4 = makeAttachmentEndpoint(attachment_tier_3_4);
  const node_tier_3_4 = new THREE.Group();
  node_tier_3_4.name = "Foliage tier 3__pivot";
  node_tier_3_4.scale.set(1, 1, 1);
  if (endpoint_tier_3_4) {
    node_tier_3_4.position.copy(endpoint_tier_3_4.start);
    node_tier_3_4.rotation.set(0.0, 0.74, 0.0);
  } else {
    node_tier_3_4.position.set(0.0, 2.25, 0.0);
    node_tier_3_4.rotation.set(0.0, 0.74, 0.0);
  }
  node_tier_3_4.userData.sculptComponent = {"id": "tier-3", "name": "Foliage tier 3", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.24, h=0.5, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 2.25, 0], "localEnd": [0, 2.75, 0]}, "dimensions": {"width": 0.48, "height": 0.5, "depth": 0.48, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 2.25, 0], "rotation": [0, 0.74, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-mid", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_3_4.userData.actionProfile = {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-mid", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}};
  (nodes["canopy"] ?? root).add(node_tier_3_4);
  nodes["tier-3"] = node_tier_3_4;
  const mesh_tier_3_4Geometry = endpoint_tier_3_4
    ? new THREE.CylinderGeometry(endpoint_tier_3_4.endRadius, endpoint_tier_3_4.baseRadius, endpoint_tier_3_4.length, 8, 4)
    : new THREE.ConeGeometry(0.5, 1, 10, 1);
  if (!endpoint_tier_3_4) {
    mesh_tier_3_4Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_tier_3_4 = new THREE.Mesh(
    mesh_tier_3_4Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_tier_3_4.name = "Foliage tier 3";
  if (endpoint_tier_3_4) {
    mesh_tier_3_4.position.copy(endpoint_tier_3_4.midpoint);
    mesh_tier_3_4.quaternion.copy(endpoint_tier_3_4.quaternion);
  }
  mesh_tier_3_4.castShadow = options.castShadow ?? true;
  mesh_tier_3_4.receiveShadow = options.receiveShadow ?? true;
  mesh_tier_3_4.userData.sculptComponent = {"id": "tier-3", "name": "Foliage tier 3", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.24, h=0.5, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 2.25, 0], "localEnd": [0, 2.75, 0]}, "dimensions": {"width": 0.48, "height": 0.5, "depth": 0.48, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 2.25, 0], "rotation": [0, 0.74, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-mid", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_3_4.add(mesh_tier_3_4);
  meshes["tier-3"] = mesh_tier_3_4;
  colliders["tier-3"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""};
  destructionGroups["canopy-mid"] ??= [];
  destructionGroups["canopy-mid"].push(node_tier_3_4);

  const attachment_tier_4_5 = {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 1.4, 0], "localEnd": [0, 1.95, 0]};
  const endpoint_tier_4_5 = makeAttachmentEndpoint(attachment_tier_4_5);
  const node_tier_4_5 = new THREE.Group();
  node_tier_4_5.name = "Foliage tier 4__pivot";
  node_tier_4_5.scale.set(1, 1, 1);
  if (endpoint_tier_4_5) {
    node_tier_4_5.position.copy(endpoint_tier_4_5.start);
    node_tier_4_5.rotation.set(0.0, 1.1, 0.0);
  } else {
    node_tier_4_5.position.set(0.0, 1.4, 0.0);
    node_tier_4_5.rotation.set(0.0, 1.1, 0.0);
  }
  node_tier_4_5.userData.sculptComponent = {"id": "tier-4", "name": "Foliage tier 4", "level": "meso", "role": "body", "importance": 0.85, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.33, h=0.55, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 1.4, 0], "localEnd": [0, 1.95, 0]}, "dimensions": {"width": 0.66, "height": 0.55, "depth": 0.66, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 1.4, 0], "rotation": [0, 1.1, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-lower", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_4_5.userData.actionProfile = {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-lower", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}};
  (nodes["canopy"] ?? root).add(node_tier_4_5);
  nodes["tier-4"] = node_tier_4_5;
  const mesh_tier_4_5Geometry = endpoint_tier_4_5
    ? new THREE.CylinderGeometry(endpoint_tier_4_5.endRadius, endpoint_tier_4_5.baseRadius, endpoint_tier_4_5.length, 8, 4)
    : new THREE.ConeGeometry(0.5, 1, 10, 1);
  if (!endpoint_tier_4_5) {
    mesh_tier_4_5Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_tier_4_5 = new THREE.Mesh(
    mesh_tier_4_5Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_tier_4_5.name = "Foliage tier 4";
  if (endpoint_tier_4_5) {
    mesh_tier_4_5.position.copy(endpoint_tier_4_5.midpoint);
    mesh_tier_4_5.quaternion.copy(endpoint_tier_4_5.quaternion);
  }
  mesh_tier_4_5.castShadow = options.castShadow ?? true;
  mesh_tier_4_5.receiveShadow = options.receiveShadow ?? true;
  mesh_tier_4_5.userData.sculptComponent = {"id": "tier-4", "name": "Foliage tier 4", "level": "meso", "role": "body", "importance": 0.85, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.33, h=0.55, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 1.4, 0], "localEnd": [0, 1.95, 0]}, "dimensions": {"width": 0.66, "height": 0.55, "depth": 0.66, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 1.4, 0], "rotation": [0, 1.1, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-lower", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_4_5.add(mesh_tier_4_5);
  meshes["tier-4"] = mesh_tier_4_5;
  colliders["tier-4"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""};
  destructionGroups["canopy-lower"] ??= [];
  destructionGroups["canopy-lower"].push(node_tier_4_5);

  const attachment_tier_5_6 = {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.55, 0], "localEnd": [0, 1.15, 0]};
  const endpoint_tier_5_6 = makeAttachmentEndpoint(attachment_tier_5_6);
  const node_tier_5_6 = new THREE.Group();
  node_tier_5_6.name = "Foliage tier 5__pivot";
  node_tier_5_6.scale.set(1, 1, 1);
  if (endpoint_tier_5_6) {
    node_tier_5_6.position.copy(endpoint_tier_5_6.start);
    node_tier_5_6.rotation.set(0.0, 1.5, 0.0);
  } else {
    node_tier_5_6.position.set(0.0, 0.55, 0.0);
    node_tier_5_6.rotation.set(0.0, 1.5, 0.0);
  }
  node_tier_5_6.userData.sculptComponent = {"id": "tier-5", "name": "Foliage tier 5", "level": "meso", "role": "body", "importance": 0.85, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.42, h=0.6, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.55, 0], "localEnd": [0, 1.15, 0]}, "dimensions": {"width": 0.84, "height": 0.6, "depth": 0.84, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 0.55, 0], "rotation": [0, 1.5, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-lower", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_5_6.userData.actionProfile = {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-lower", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}};
  (nodes["canopy"] ?? root).add(node_tier_5_6);
  nodes["tier-5"] = node_tier_5_6;
  const mesh_tier_5_6Geometry = endpoint_tier_5_6
    ? new THREE.CylinderGeometry(endpoint_tier_5_6.endRadius, endpoint_tier_5_6.baseRadius, endpoint_tier_5_6.length, 8, 4)
    : new THREE.ConeGeometry(0.5, 1, 10, 1);
  if (!endpoint_tier_5_6) {
    mesh_tier_5_6Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_tier_5_6 = new THREE.Mesh(
    mesh_tier_5_6Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_tier_5_6.name = "Foliage tier 5";
  if (endpoint_tier_5_6) {
    mesh_tier_5_6.position.copy(endpoint_tier_5_6.midpoint);
    mesh_tier_5_6.quaternion.copy(endpoint_tier_5_6.quaternion);
  }
  mesh_tier_5_6.castShadow = options.castShadow ?? true;
  mesh_tier_5_6.receiveShadow = options.receiveShadow ?? true;
  mesh_tier_5_6.userData.sculptComponent = {"id": "tier-5", "name": "Foliage tier 5", "level": "meso", "role": "body", "importance": 0.85, "confidence": 0.85, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.42, h=0.6, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.55, 0], "localEnd": [0, 1.15, 0]}, "dimensions": {"width": 0.84, "height": 0.6, "depth": 0.84, "units": "relative-to-tree-height", "confidence": 0.8}, "transform": {"position": [0, 0.55, 0], "rotation": [0, 1.5, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.8}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-lower", "seamRefs": [], "detachableFragments": [], "breakImpulse": 5, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_5_6.add(mesh_tier_5_6);
  meshes["tier-5"] = mesh_tier_5_6;
  colliders["tier-5"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""};
  destructionGroups["canopy-lower"] ??= [];
  destructionGroups["canopy-lower"].push(node_tier_5_6);

  const attachment_tier_6_7 = {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.1, 0], "localEnd": [0, 0.75, 0]};
  const endpoint_tier_6_7 = makeAttachmentEndpoint(attachment_tier_6_7);
  const node_tier_6_7 = new THREE.Group();
  node_tier_6_7.name = "Foliage tier 6 (base)__pivot";
  node_tier_6_7.scale.set(1, 1, 1);
  if (endpoint_tier_6_7) {
    node_tier_6_7.position.copy(endpoint_tier_6_7.start);
    node_tier_6_7.rotation.set(0.0, 1.9, 0.0);
  } else {
    node_tier_6_7.position.set(0.0, 0.1, 0.0);
    node_tier_6_7.rotation.set(0.0, 1.9, 0.0);
  }
  node_tier_6_7.userData.sculptComponent = {"id": "tier-6", "name": "Foliage tier 6 (base)", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.9, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true. Widest/base tier.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.5, h=0.65, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.1, 0], "localEnd": [0, 0.75, 0]}, "dimensions": {"width": 1, "height": 0.65, "depth": 1, "units": "relative-to-tree-height", "confidence": 0.9}, "transform": {"position": [0, 0.1, 0], "rotation": [0, 1.9, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-base", "seamRefs": [], "detachableFragments": [], "breakImpulse": 8, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "tier-radius-gradient", "kind": "radial-taper", "description": "Base tier has largest radius ~0.5; defines widest point of tree silhouette", "evidenceRef": "full-object"}], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_6_7.userData.actionProfile = {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-base", "seamRefs": [], "detachableFragments": [], "breakImpulse": 8, "debrisMaterial": "mat-canopy"}};
  (nodes["canopy"] ?? root).add(node_tier_6_7);
  nodes["tier-6"] = node_tier_6_7;
  const mesh_tier_6_7Geometry = endpoint_tier_6_7
    ? new THREE.CylinderGeometry(endpoint_tier_6_7.endRadius, endpoint_tier_6_7.baseRadius, endpoint_tier_6_7.length, 8, 4)
    : new THREE.ConeGeometry(0.5, 1, 10, 1);
  if (!endpoint_tier_6_7) {
    mesh_tier_6_7Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_tier_6_7 = new THREE.Mesh(
    mesh_tier_6_7Geometry,
    materialMap["mat-canopy"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_tier_6_7.name = "Foliage tier 6 (base)";
  if (endpoint_tier_6_7) {
    mesh_tier_6_7.position.copy(endpoint_tier_6_7.midpoint);
    mesh_tier_6_7.quaternion.copy(endpoint_tier_6_7.quaternion);
  }
  mesh_tier_6_7.castShadow = options.castShadow ?? true;
  mesh_tier_6_7.receiveShadow = options.receiveShadow ?? true;
  mesh_tier_6_7.userData.sculptComponent = {"id": "tier-6", "name": "Foliage tier 6 (base)", "level": "meso", "role": "body", "importance": 0.9, "confidence": 0.9, "primitive": "cone", "topologyClass": "open-shell", "topologyRationale": "ConeGeometry with 7 segments, flatShading:true. Widest/base tier.", "geometryDescriptor": {"topologyIntent": "ConeGeometry(r=0.5, h=0.65, segments=7, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "canopy", "attachment": {"parentSocket": "canopy", "contactType": "overlap", "embedDepth": 0, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0.1, 0], "localEnd": [0, 0.75, 0]}, "dimensions": {"width": 1, "height": 0.65, "depth": 1, "units": "relative-to-tree-height", "confidence": 0.9}, "transform": {"position": [0, 0.1, 0], "rotation": [0, 1.9, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "appendage", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "canopy-base", "seamRefs": [], "detachableFragments": [], "breakImpulse": 8, "debrisMaterial": "mat-canopy"}}, "material": "mat-canopy", "materialLayers": ["mat-canopy"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "tier-radius-gradient", "kind": "radial-taper", "description": "Base tier has largest radius ~0.5; defines widest point of tree silhouette", "evidenceRef": "full-object"}], "surfaceDetail": {"macroRoughness": 0, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(91, 122, 66, 1.0)", "secondaryAlbedo": "rgba(74, 106, 53, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.6, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly foliage; closest material class is wood (organic fibrous); flat single color; materialClassConfidence 0.6 since foliage != wood but no better category available"}};
  node_tier_6_7.add(mesh_tier_6_7);
  meshes["tier-6"] = mesh_tier_6_7;
  colliders["tier-6"] = {"type": "none", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": ""};
  destructionGroups["canopy-base"] ??= [];
  destructionGroups["canopy-base"].push(node_tier_6_7);

  const attachment_trunk_8 = {"parentSocket": "root", "contactType": "embed", "embedDepth": 0.02, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0, 0], "localEnd": [0, 0.6, 0]};
  const endpoint_trunk_8 = makeAttachmentEndpoint(attachment_trunk_8);
  const node_trunk_8 = new THREE.Group();
  node_trunk_8.name = "Trunk__pivot";
  node_trunk_8.scale.set(1, 1, 1);
  if (endpoint_trunk_8) {
    node_trunk_8.position.copy(endpoint_trunk_8.start);
    node_trunk_8.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_trunk_8.position.set(0.0, 0.0, 0.0);
    node_trunk_8.rotation.set(0.0, 0.0, 0.0);
  }
  node_trunk_8.userData.sculptComponent = {"id": "trunk", "name": "Trunk", "level": "meso", "role": "body", "importance": 0.85, "confidence": 0.9, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "CylinderGeometry with 6 segments and flatShading:true for low-poly hexagonal trunk look.", "geometryDescriptor": {"topologyIntent": "CylinderGeometry(rTop=0.04, rBottom=0.05, height=0.6, segments=6, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "root", "attachment": {"parentSocket": "root", "contactType": "embed", "embedDepth": 0.02, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0, 0], "localEnd": [0, 0.6, 0]}, "dimensions": {"width": 0.1, "height": 0.6, "depth": 0.1, "units": "relative-to-tree-height", "confidence": 0.9}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "body", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0.3, 0], "scale": [0.05, 0.3, 0.05], "isTrigger": false, "notes": "Narrow capsule for trunk"}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "trunk", "seamRefs": [], "detachableFragments": [], "breakImpulse": 10, "debrisMaterial": "mat-trunk"}}, "material": "mat-trunk", "materialLayers": ["mat-trunk"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "trunk-narrow-cylinder", "kind": "cylindrical-shaft", "description": "Narrow 6-sided cylinder; dark reddish-maroon (#3d2016); visible below bottom foliage tier; diameter ~0.08 canopy-base-radius", "evidenceRef": "full-object"}], "surfaceDetail": {"macroRoughness": 0.9, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": "Flat-shaded dark maroon, no texture detail"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(61, 32, 22, 1.0)", "secondaryAlbedo": "rgba(50, 25, 15, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.85, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly tree trunk; dark reddish-maroon bark; flat single color"}};
  node_trunk_8.userData.actionProfile = {"animationRole": "body", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0.3, 0], "scale": [0.05, 0.3, 0.05], "isTrigger": false, "notes": "Narrow capsule for trunk"}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "trunk", "seamRefs": [], "detachableFragments": [], "breakImpulse": 10, "debrisMaterial": "mat-trunk"}};
  (nodes["root"] ?? root).add(node_trunk_8);
  nodes["trunk"] = node_trunk_8;
  const mesh_trunk_8Geometry = endpoint_trunk_8
    ? new THREE.CylinderGeometry(endpoint_trunk_8.endRadius, endpoint_trunk_8.baseRadius, endpoint_trunk_8.length, 8, 4)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 4);
  if (!endpoint_trunk_8) {
    mesh_trunk_8Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_trunk_8 = new THREE.Mesh(
    mesh_trunk_8Geometry,
    materialMap["mat-trunk"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_trunk_8.name = "Trunk";
  if (endpoint_trunk_8) {
    mesh_trunk_8.position.copy(endpoint_trunk_8.midpoint);
    mesh_trunk_8.quaternion.copy(endpoint_trunk_8.quaternion);
  }
  mesh_trunk_8.castShadow = options.castShadow ?? true;
  mesh_trunk_8.receiveShadow = options.receiveShadow ?? true;
  mesh_trunk_8.userData.sculptComponent = {"id": "trunk", "name": "Trunk", "level": "meso", "role": "body", "importance": 0.85, "confidence": 0.9, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "CylinderGeometry with 6 segments and flatShading:true for low-poly hexagonal trunk look.", "geometryDescriptor": {"topologyIntent": "CylinderGeometry(rTop=0.04, rBottom=0.05, height=0.6, segments=6, flatShading=true)", "edgeTreatment": {"type": "none", "bevelRadius": 0, "segments": 1}, "deformationStack": [], "uvStrategy": "none", "normalStrategy": "flat-per-face"}, "parent": "root", "attachment": {"parentSocket": "root", "contactType": "embed", "embedDepth": 0.02, "overlap": 0.05, "gapTolerance": 0.01, "localStart": [0, 0, 0], "localEnd": [0, 0.6, 0]}, "dimensions": {"width": 0.1, "height": 0.6, "depth": 0.1, "units": "relative-to-tree-height", "confidence": 0.9}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "body", "pivot": {"mode": "base-center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.9}, "transformChannels": {"translate": false, "rotate": false, "scale": false, "bend": false, "twist": false, "detach": true, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0.3, 0], "scale": [0.05, 0.3, 0.05], "isTrigger": false, "notes": "Narrow capsule for trunk"}, "constraints": [], "destruction": {"breakable": true, "fractureGroup": "trunk", "seamRefs": [], "detachableFragments": [], "breakImpulse": 10, "debrisMaterial": "mat-trunk"}}, "material": "mat-trunk", "materialLayers": ["mat-trunk"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "trunk-narrow-cylinder", "kind": "cylindrical-shaft", "description": "Narrow 6-sided cylinder; dark reddish-maroon (#3d2016); visible below bottom foliage tier; diameter ~0.08 canopy-base-radius", "evidenceRef": "full-object"}], "surfaceDetail": {"macroRoughness": 0.9, "microRoughness": 0, "bumpAmplitude": 0, "normalPattern": "flat", "displacementPattern": "none", "occlusionPattern": "", "edgeWearPattern": "", "notes": "Flat-shaded dark maroon, no texture detail"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(61, 32, 22, 1.0)", "secondaryAlbedo": "rgba(50, 25, 15, 1.0)", "materialClass": "wood", "materialClassConfidence": 0.85, "finish": "matte-flat-lambert", "procedural": "flatShading", "notes": "Low-poly tree trunk; dark reddish-maroon bark; flat single color"}};
  node_trunk_8.add(mesh_trunk_8);
  meshes["trunk"] = mesh_trunk_8;
  colliders["trunk"] = {"type": "capsule", "offset": [0, 0.3, 0], "scale": [0.05, 0.3, 0.05], "isTrigger": false, "notes": "Narrow capsule for trunk"};
  destructionGroups["trunk"] ??= [];
  destructionGroups["trunk"].push(node_trunk_8);

  root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups } satisfies ProceduralModelRuntime;
  root.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  root.userData.actionReadiness = {
    note: 'Use root.userData.sculptRuntime.nodes for transforms, sockets for attachments, colliders for physics proxies, and destructionGroups for breakable sets.',
  };
  return root;
}

export function createPinetreeSmallLookDevLights(
  mode: 'neutral' | 'grazing' | 'reference' = 'neutral',
): THREE.Group {
  const lights = new THREE.Group();
  lights.name = "pinetree_small look-dev lights";
  const hemi = new THREE.HemisphereLight(
    mode === 'reference' ? 0xfff0d6 : 0xf2f4ff,
    0x363b42,
    mode === 'grazing' ? 0.28 : mode === 'reference' ? 0.72 : 0.85,
  );
  lights.add(hemi);
  const key = new THREE.DirectionalLight(
    mode === 'reference' ? 0xffcf8a : 0xfff4e8,
    mode === 'grazing' ? 4.2 : mode === 'reference' ? 2.6 : 2.15,
  );
  if (mode === 'grazing') key.position.set(7.5, 1.1, 4.0);
  else if (mode === 'reference') key.position.set(-4.5, 7.5, 5.0);
  else key.position.set(-4.0, 6.0, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 7;
  key.shadow.blurSamples = 24;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -2.6;
  key.shadow.camera.right = 2.6;
  key.shadow.camera.top = 2.6;
  key.shadow.camera.bottom = -2.6;
  key.shadow.camera.updateProjectionMatrix();
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xa8c4ff, mode === 'grazing' ? 0.12 : 0.42);
  fill.position.set(4.0, 3.0, 3.5);
  lights.add(fill);
  const rim = new THREE.DirectionalLight(0xfff1c4, mode === 'grazing' ? 0.28 : 0.85);
  rim.position.set(0.5, 4.5, -6.0);
  lights.add(rim);
  lights.userData.reviewMode = mode;
  lights.userData.lightingFromPhoto = [{"role": "key", "type": "directional", "description": "Sun from upper-right; exposure 1.0; toneMapping LinearToneMapping; lighter foliage facets face upper-right", "direction": [0.5, 0.8, 0.5], "color": "#fff5e0", "intensity": 1.2, "exposure": 1, "toneMapping": "LinearToneMapping", "notes": "Visible in reference: sun-facing facets on foliage tiers read ~40% brighter than shadow-facing facets; validates directional key light"}, {"role": "ambient-hemisphere", "type": "HemisphereLight", "description": "Sky hemisphere ambient; pale blue above (#b0c8e8) muted green-yellow ground (#a8b870); exposure 1.0; fill light", "skyColor": "#b0c8e8", "groundColor": "#a8b870", "intensity": 0.4, "exposure": 1, "toneMapping": "LinearToneMapping", "notes": "Reference background shows pale blue sky; ground is muted yellow-green; hemisphere fills shadow faces with cool blue tint"}, {"role": "contact-shadow", "type": "shadow", "description": "Soft contact shadow and ground shadow cast by tree onto terrain; ambient occlusion approximation at trunk base; ground shadow radius 0.5", "contactShadow": "soft-ground-shadow-radius-0.5", "ambientOcclusion": "baked-AO at trunk-canopy junction", "groundShadowBehavior": "soft-directional-shadow-matching-key-light", "exposure": 1, "toneMapping": "LinearToneMapping", "notes": "Reference shows tree casts a shadow on the ground terrain; trunk base has slight AO darkening"}];
  lights.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  return lights;
}

// PBR materials (clearcoat/iridescence/transmission/anisotropy) need an environment
// map to visually behave as intended — call this once per renderer and assign the
// result to scene.environment before rendering. No external HDR asset required.
export function createPinetreeSmallEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return texture;
}

// Plan 1.3 §3.2 — auto-framing by bounding box. The Divine Eye can only compare a
// render to the reference if the object is FRAMED consistently (an object framed
// differently scores as wrong even when its shape is right). This positions the camera
// deterministically from the object's bounding box so it fills the frame at a stable
// margin, and sets near/far to the object scale. Call after adding the model to the
// scene, and again on resize (after updating camera.aspect).
export function framePinetreeSmallCamera(
  camera: THREE.PerspectiveCamera,
  object: THREE.Object3D,
  options: { margin?: number; azimuthDeg?: number; elevationDeg?: number } = {},
): void {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const margin = options.margin ?? 1.15;
  const maxDim = Math.max(size.x, size.y, size.z) * margin;
  const fov = (camera.fov * Math.PI) / 180;
  // distance so the largest object dimension fits vertically in the frame
  const distance = (maxDim / 2) / Math.tan(fov / 2);
  const az = ((options.azimuthDeg ?? 0) * Math.PI) / 180;
  const el = ((options.elevationDeg ?? 0) * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  );
  camera.position.copy(center).addScaledVector(dir, distance);
  camera.near = Math.max(0.01, distance - maxDim);
  camera.far = distance + maxDim * 2;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

// Plan 1.3 §3.2c — PRESENTATION composer (DOF + bloom). CRITICAL (R-POSTFX): this is
// for the showcase/hero render ONLY. The Divine Eye's EVALUATION render MUST use a
// plain renderer with NO composer — bloom blows highlights and DOF blurs edges, which
// would corrupt the deterministic IoU/DCD/edge/blowout signals. Enable dof/bloom ONLY
// when the reference photo actually exhibits them (detect_reference_effects.py authorizes).
export function createPinetreeSmallPresentationComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { dof?: boolean; bloom?: boolean; bloomStrength?: number; dofFocus?: number; dofAperture?: number } = {},
): EffectComposer {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (options.dof) {
    composer.addPass(new BokehPass(scene, camera, {
      focus: options.dofFocus ?? 10.0,
      aperture: options.dofAperture ?? 0.0002,
      maxblur: 0.01,
    }));
  }
  if (options.bloom) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    composer.addPass(new UnrealBloomPass(size, options.bloomStrength ?? 0.4, 0.4, 0.85));
  }
  return composer;
}

export function configurePinetreeSmallRenderer(renderer: THREE.WebGLRenderer): void {
  // Load-bearing for view-dependent finishes (anodized / Doppler): without ACES + sRGB
  // the environment reflection reads flat/washed instead of a believable metal response.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

export function createPinetreeSmallInspectControls(
  camera: THREE.Camera,
  domElement: HTMLElement,
): OrbitControls {
  // View-dependent finishes only read correctly once the user orbits — their color
  // comes from the environment reflection, not albedo, so free rotation matters here.
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.minDistance = 1.0;
  controls.maxDistance = 8.0;
  controls.autoRotate = false;
  return controls;
}
