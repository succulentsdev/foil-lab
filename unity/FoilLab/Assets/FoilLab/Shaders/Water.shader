// Water.shader — the web build's lake surface (env.js WATER_VS / WATER_FS), converted by unity/tools/glsl2hlsl.py.
// Same state as three's material: premultiplied alpha, no depth write, both faces, drawn before other transparents.
//
// Feature defines, as the web sets them: WATER_SUNSHADOW (URP main-light shadows stand in for three's map) and
// USE_ATM_ENV (Unity's reflection probe stands in for the PMREM).
// _FL_REFR: USE_REFR, the refraction / depth-water pass. URP's opaque and depth textures stand in for env.js's
//   pre-pass target (uSceneTex / uSceneDepth): turn on Opaque Texture (no downsampling) and Depth Texture on the URP asset.
//   gl_FragCoord.xy is fed as GetNormalizedScreenSpaceUV × uBufSize and the fragment stage's projectionMatrix is unflipped
//   (× _ProjectionParams.x), so every screen uv the GLSL computes lands where Unity's textures keep it. Depth: on reversed-Z
//   platforms PlanarAndRefraction sets uCamNF = (far, near), which makes dwLinZ() of a raw reversed depth exact.
// _FL_PLANAR: USE_PLANAR, the half-res planar mirror (PlanarAndRefraction renders it; uPlanarTex / uPlanarMat).
// _FL_WAKE: the GPU wake field (wakefield.js via WakeFieldView): height in the vertex stage, slope and foam in the
//   fragment stage.
// _FL_WATER_LITE: the phone shader (env.js WATER_FS_LITE: one detail layer, simplified main).
Shader "FoilLab/Water"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent-10" "IgnoreProjector" = "True" }

        Pass
        {
            Name "FoilLabWater"
            Tags { "LightMode" = "UniversalForward" }
            Blend One OneMinusSrcAlpha
            ZWrite Off
            ZTest LEqual
            Cull Off

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex FL_WaterVert
            #pragma fragment FL_WaterFrag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #pragma shader_feature_local _ _FL_WATER_LITE
            #pragma shader_feature_local _ _FL_WAKE
            #pragma multi_compile_local _ _FL_REFR
            #pragma multi_compile_local _ _FL_PLANAR

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            #define WATER_SUNSHADOW
            #define USE_ATM_ENV
            #if defined(_FL_WAKE)
                #define USE_WAKE        // env.js: set when createWakeField is supported (WakeFieldView supplies uWake*)
            #endif
            #if defined(_FL_REFR)
                #define USE_REFR
                #define uSceneTex _CameraOpaqueTexture          // URP's copy of the opaques (env.js's pre-pass colour)
                #define sampler_uSceneTex sampler_CameraOpaqueTexture
                #define uSceneDepth _CameraDepthTexture         // ... and its depth
                #define sampler_uSceneDepth sampler_CameraDepthTexture
            #endif
            #if defined(_FL_PLANAR)
                #define USE_PLANAR
            #endif
            #if defined(_FL_WATER_LITE)
                #define WATER_LOW
                #define WATER_LITE
            #endif

            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Generated/WaterVaryings.hlsl"

            // three compiles the vertex and fragment GLSL as separate programs, which declare the same uniforms and helpers;
            // Unity compiles each stage on its own with SHADER_STAGE_* defined, so each stage includes only its own half.
            #if defined(SHADER_STAGE_VERTEX)
                #include "Generated/WaterVS.hlsl"

                struct FL_WaterAttributes
                {
                    float3 positionOS : POSITION;   // WaterGridBuilder: the web build's grid (x, 0, z)
                    float2 uv : TEXCOORD0;          // x: aSpacing, the grid spacing at the vertex (m)
                };

                FL_WATER_V2F FL_WaterVert(FL_WaterAttributes v)
                {
                    position = FL_ToWeb(v.positionOS);
                    aSpacing = v.uv.x;
                    water_vs_main();
                    FL_WATER_V2F o = (FL_WATER_V2F)0;
                    FL_WATER_Pack(o);
                    o.positionCS = _glPosition;
                    return o;
                }
            #else
                // screen uvs from clip positions: the GL convention (y up), as Unity's screen textures are sampled
                #undef projectionMatrix
                #define projectionMatrix mul(float4x4(1, 0, 0, 0, 0, _ProjectionParams.x, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1), UNITY_MATRIX_P)
                #if defined(_FL_WATER_LITE)
                    #include "Generated/WaterFSLite.hlsl"
                #else
                    #include "Generated/WaterFS.hlsl"
                #endif

                float4 FL_WaterFrag(FL_WATER_V2F i) : SV_Target
                {
                    FL_WATER_Unpack(i);
                    _glFragCoord = i.positionCS;
                    #if defined(_FL_REFR)
                        _glFragCoord.xy = GetNormalizedScreenSpaceUV(i.positionCS) * uBufSize;   // xy / uBufSize = Unity's screen uv
                    #endif
                    _glFragColor = float4(0, 0, 0, 0);
                    water_fs_main();
                    return _glFragColor;
                }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
