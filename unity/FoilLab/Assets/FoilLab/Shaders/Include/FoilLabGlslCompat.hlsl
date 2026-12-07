// FoilLabGlslCompat.hlsl — what three.js gives a ShaderMaterial, rebuilt for URP, so the converted web shaders
// (Shaders/Generated, unity/tools/glsl2hlsl.py) compile and compute the same thing.
//
// Frame: the converted shaders keep running in the web build's right-handed frame (wave directions, the moon / sun
// direction, uniforms from EnvLookData). Positions enter through FL_ToWeb and leave through viewMatrix below, which
// carries the z mirror into Unity's view space. Include after URP's Core.hlsl and Lighting.hlsl.
#ifndef FOILLAB_GLSL_COMPAT_INCLUDED
#define FOILLAB_GLSL_COMPAT_INCLUDED

// ---- frame ------------------------------------------------------------------------------------------------------
static const float4x4 FL_MIRROR_Z = float4x4(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1);
float3 FL_ToWeb(float3 p) { return float3(p.x, p.y, -p.z); }
float3 FL_ToUnity(float3 p) { return float3(p.x, p.y, -p.z); }

// ---- three.js built-ins (web frame) -----------------------------------------------------------------------------
#define cameraPosition FL_ToWeb(_WorldSpaceCameraPos)
#define viewMatrix mul(UNITY_MATRIX_V, FL_MIRROR_Z)        // web world -> Unity view space (right-handed, -z forward, as three)
#define projectionMatrix UNITY_MATRIX_P                    // GPU projection (platform-adjusted)
#define modelViewMatrix mul(UNITY_MATRIX_MV, FL_MIRROR_Z)  // for meshes whose attribute positions went through FL_ToWeb
// the renderer writes linear values to Unity's (linear colour space) target; the sRGB encode is the GPU's, as three's
// linearToOutputTexel is on an sRGB canvas. These shaders are display-referred: URP tonemapping stays off (Volume).
#define linearToOutputTexel(c) (c)

static float3 position;          // the vertex position attribute (web frame), set by the vertex wrapper
static float4 _glPosition;
static float4 _glFragColor;
static float4 _glFragCoord;      // SV_Position: pixel centres. NOTE y runs top-down on D3D and z is reversed there;
                                 // only the (off) refraction path reads it as GL window coordinates.
static float2 _glPointCoord;

// ---- GLSL maths not in HLSL -------------------------------------------------------------------------------------
float  glsl_mod(float x, float y)   { return x - y * floor(x / y); }
float2 glsl_mod(float2 x, float y)  { return x - y * floor(x / y); }
float3 glsl_mod(float3 x, float y)  { return x - y * floor(x / y); }
float4 glsl_mod(float4 x, float y)  { return x - y * floor(x / y); }
float2 glsl_mod(float2 x, float2 y) { return x - y * floor(x / y); }
float3 glsl_mod(float3 x, float3 y) { return x - y * floor(x / y); }
float4 glsl_mod(float4 x, float4 y) { return x - y * floor(x / y); }

// ---- the sun's shadow on the water (web: three's packed-depth shadow map, 3x3 taps) -------------------------------
// URP's main-light shadow map stands in; its own filter (soft shadows setting) replaces the 3x3 tap pattern.
#if defined(WATER_SUNSHADOW) && defined(SHADER_STAGE_FRAGMENT)
float sunShadowR(float3 wp, float rad)
{
    float4 sc = TransformWorldToShadowCoord(FL_ToUnity(wp));
    return MainLightRealtimeShadow(sc);
}
float sunShadow(float3 wp) { return sunShadowR(wp, 1.5); }
// shadows.js cascade B (terrain, conifers and landmarks on the near water) arrives with the terrain port
float wideShadowR(float3 wp, float rad) { return 1.0; }
float wideShadow(float3 wp) { return 1.0; }
#endif

// ---- the sky's environment map (web: three's PMREM, textureCubeUV) ------------------------------------------------
// Unity's reflection probe for the object (by default the skybox's), mip from roughness the way URP's own lit shaders do.
float4 FL_TextureCubeUV(float3 dirWeb, float roughness)
{
    float mip = PerceptualRoughnessToMipmapLevel(saturate(roughness));
    float4 enc = SAMPLE_TEXTURECUBE_LOD(unity_SpecCube0, samplerunity_SpecCube0, FL_ToUnity(dirWeb), mip);
    return float4(DecodeHDREnvironment(enc, unity_SpecCube0_HDR), 1.0);
}

#endif
