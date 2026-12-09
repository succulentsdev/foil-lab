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
#define modelMatrix mul(FL_MIRROR_Z, mul(UNITY_MATRIX_M, FL_MIRROR_Z))   // web object -> web world
// the renderer writes linear values to Unity's (linear colour space) target; the sRGB encode is the GPU's, as three's
// linearToOutputTexel is on an sRGB canvas. These shaders are display-referred: URP tonemapping stays off (Volume).
#define linearToOutputTexel(c) (c)

static float3 position;          // the vertex position attribute (web frame), set by the vertex wrapper
static float4 _glPosition;
static float4 _glFragColor;
static float4 _glFragCoord;      // SV_Position: pixel centres. NOTE y runs top-down on D3D and z is reversed there;
                                 // only the (off) refraction path reads it as GL window coordinates.
static float2 _glPointCoord;
static float _glPointSize;         // point sprites: FineSpray.shader expands each point into a quad of this many pixels

// ---- three's toneMapping() for materials that keep <tonemapping_fragment> (the day dome) -----------------------------
// r160 AgX (FL_ToneMapKind 2, LOOK.toneMapping by day) or ACESFilmic (1), at renderer.toneMappingExposure; the same
// code as env.js atmTone. GLSL mat3(c0, c1, c2) * v is written out column by column.
float toneMappingExposure;
float FL_ToneMapKind;
float3 FL_Col3(float3 c0, float3 c1, float3 c2, float3 v) { return c0 * v.x + c1 * v.y + c2 * v.z; }
float3 toneMapping(float3 e)
{
    if (FL_ToneMapKind < 0.5) return e;
    if (FL_ToneMapKind > 1.5)
    {
        float3 a = FL_Col3(float3(0.6274, 0.0691, 0.0164), float3(0.3293, 0.9195, 0.0880), float3(0.0433, 0.0113, 0.8956), e * toneMappingExposure);
        a = FL_Col3(float3(0.856627153315983, 0.137318972929847, 0.11189821299995), float3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
                    float3(0.0482516061458583, 0.101439036467562, 0.811302368396859), a);
        a = clamp((log2(max(a, 1e-10)) + 12.47393) / 16.499999, 0.0, 1.0);
        float3 a2 = a * a, a4 = a2 * a2;
        a = 15.5 * a4 * a2 - 40.14 * a4 * a + 31.96 * a4 - 6.868 * a2 * a + 0.4298 * a2 + 0.1191 * a - 0.00232;
        a = FL_Col3(float3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), float3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
                    float3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405), a);
        return clamp(FL_Col3(float3(1.6605, -0.1246, -0.0182), float3(-0.5876, 1.1329, -0.1006), float3(-0.0728, -0.0083, 1.1187), pow(max(a, 0.0), 2.2)), 0.0, 1.0);
    }
    float3 v = FL_Col3(float3(0.59719, 0.07600, 0.02840), float3(0.35458, 0.90834, 0.13383), float3(0.04823, 0.01566, 0.83777), e * toneMappingExposure / 0.6);
    v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
    return clamp(FL_Col3(float3(1.60475, -0.10208, -0.00327), float3(-0.53108, 1.10813, -0.07276), float3(-0.07367, -0.00605, 1.07602), v), 0.0, 1.0);
}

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
    float mip = PerceptualRoughnessToMipmapLevel(saturate(roughness), 6u);
    float4 enc = SAMPLE_TEXTURECUBE_LOD(unity_SpecCube0, samplerunity_SpecCube0, FL_ToUnity(dirWeb), mip);
    return float4(DecodeHDREnvironment(enc, unity_SpecCube0_HDR), 1.0);
}

#endif
