// three.js for the terrain bake (tools/extract_terrain.mjs): three r160's real maths, attributes, geometries, objects
// and materials (vendor/three, verbatim from three@0.160.0/src, MIT), so createTerrain() builds the same arrays as in
// the browser. Nothing renders; loaders and the renderer are absent (the bake passes decoded images via opts.data).
export * from './vendor/three/src/constants.js';
export { Vector2 } from './vendor/three/src/math/Vector2.js';
export { Vector3 } from './vendor/three/src/math/Vector3.js';
export { Vector4 } from './vendor/three/src/math/Vector4.js';
export { Matrix3 } from './vendor/three/src/math/Matrix3.js';
export { Matrix4 } from './vendor/three/src/math/Matrix4.js';
export { Quaternion } from './vendor/three/src/math/Quaternion.js';
export { Euler } from './vendor/three/src/math/Euler.js';
export { Color } from './vendor/three/src/math/Color.js';
export { ColorManagement } from './vendor/three/src/math/ColorManagement.js';
export { Box3 } from './vendor/three/src/math/Box3.js';
export * as MathUtils from './vendor/three/src/math/MathUtils.js';
export * from './vendor/three/src/core/BufferAttribute.js';
export { InstancedBufferAttribute } from './vendor/three/src/core/InstancedBufferAttribute.js';
export { BufferGeometry } from './vendor/three/src/core/BufferGeometry.js';
export { Object3D } from './vendor/three/src/core/Object3D.js';
export { Group } from './vendor/three/src/objects/Group.js';
export { Mesh } from './vendor/three/src/objects/Mesh.js';
export { InstancedMesh } from './vendor/three/src/objects/InstancedMesh.js';
export { Points } from './vendor/three/src/objects/Points.js';
export { PlaneGeometry } from './vendor/three/src/geometries/PlaneGeometry.js';
export { BoxGeometry } from './vendor/three/src/geometries/BoxGeometry.js';
export { ConeGeometry } from './vendor/three/src/geometries/ConeGeometry.js';
export { CylinderGeometry } from './vendor/three/src/geometries/CylinderGeometry.js';
export { IcosahedronGeometry } from './vendor/three/src/geometries/IcosahedronGeometry.js';
export { OctahedronGeometry } from './vendor/three/src/geometries/OctahedronGeometry.js';
export { DodecahedronGeometry } from './vendor/three/src/geometries/DodecahedronGeometry.js';
export { Material } from './vendor/three/src/materials/Material.js';
export { MeshStandardMaterial } from './vendor/three/src/materials/MeshStandardMaterial.js';
export { MeshBasicMaterial } from './vendor/three/src/materials/MeshBasicMaterial.js';
export { ShaderMaterial } from './vendor/three/src/materials/ShaderMaterial.js';
export { Texture } from './vendor/three/src/textures/Texture.js';
export { DataTexture } from './vendor/three/src/textures/DataTexture.js';
// for landmarks.js (the course's points and obstacles, extract_course in extract_terrain.mjs)
export { PointsMaterial } from './vendor/three/src/materials/PointsMaterial.js';
export { SphereGeometry } from './vendor/three/src/geometries/SphereGeometry.js';
export { PointLight } from './vendor/three/src/lights/PointLight.js';
export { CatmullRomCurve3 } from './vendor/three/src/extras/curves/CatmullRomCurve3.js';
// fantasy-map geometry (extract_fantasy.mjs): more of three r160's own sources (vendor/three, verbatim)
export { TubeGeometry } from './vendor/three/src/geometries/TubeGeometry.js';
export { TorusGeometry } from './vendor/three/src/geometries/TorusGeometry.js';
export { LatheGeometry } from './vendor/three/src/geometries/LatheGeometry.js';
export { ExtrudeGeometry } from './vendor/three/src/geometries/ExtrudeGeometry.js';
export { ShapeGeometry } from './vendor/three/src/geometries/ShapeGeometry.js';
export { Shape } from './vendor/three/src/extras/core/Shape.js';
export { Path } from './vendor/three/src/extras/core/Path.js';
export { QuadraticBezierCurve3 } from './vendor/three/src/extras/curves/QuadraticBezierCurve3.js';
export { Plane } from './vendor/three/src/math/Plane.js';
export { CircleGeometry } from './vendor/three/src/geometries/CircleGeometry.js';
