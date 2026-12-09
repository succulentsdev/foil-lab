// FantasyFx.shader — materials.js fxMaterial for Unity (phase 7d-2): the fantasy maps' stylised lit props. The fragment stage is the web GLSL converted by
// unity/tools/build_fantasy_shaders.sh (Generated/FantasyFxFS.hlsl); its feature defines became run-time tests of the material's _Feat bitmask
// (Runtime/Presentation/Generated/FantasyFeatures.cs), so this one shader serves every feature set. The vertex stage is FX_VS by hand: SWAY lean (uSway, uWind),
// instance matrix / colour from _FlInstMatrix / _FlInstColor (TerrainView's buffers, drawn with RenderMeshPrimitives) and the toroidal wrap of instanced
// props round the boat (uWrapC, uWrapT). Everything computes in the web frame (z mirrored), as the other converted shaders (FoilLabGlslCompat.hlsl).
// Globals (Shader.SetGlobal*, FantasyMapView): uTime uSunDir uSunCol uAmbSky uAmbGround uFogCol uFogSun uFogDen uFogHeight uWrapC uWrapT uWind,
// toneMappingExposure, FL_ToneMapKind (ACES: the host sets it for a map). Colours are Vector properties: the bake's linear values, untouched by Unity's colour conversion.
Shader "FoilLab/FantasyFx"
{
    Properties
    {
        uColor ("Color", Vector) = (0.53, 0.53, 0.53, 1)
        uColor2 ("Color 2", Vector) = (0.53, 0.53, 0.53, 1)
        uEmissive ("Emissive", Vector) = (0, 0, 0, 1)
        uEmissive2 ("Emissive 2", Vector) = (0, 0, 0, 1)
        uRim ("Rim", Vector) = (0, 0, 0, 1)
        uRimPow ("Rim power", Float) = 3
        uParams ("Params", Vector) = (1, 1, 0, 1)
        uParams2 ("Params 2", Vector) = (0, 1, 1, 0)
        uDetail ("Detail", Vector) = (0.5, 0, 0, 0.9167)
        uAlpha ("Alpha", Float) = 1
        uSpec ("Spec", Float) = 0.15
        uSway ("Sway", Vector) = (0, 1, 1, 0)
        _Feat ("Feature mask", Float) = 0
        [Enum(UnityEngine.Rendering.BlendMode)] _SrcBlend ("Src", Float) = 1
        [Enum(UnityEngine.Rendering.BlendMode)] _DstBlend ("Dst", Float) = 0
        [Enum(Off, 0, On, 1)] _ZWrite ("ZWrite", Float) = 1
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull", Float) = 2
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }
        Pass
        {
            Name "FantasyFx"
            Tags { "LightMode" = "UniversalForward" }
            Blend [_SrcBlend] [_DstBlend]
            ZWrite [_ZWrite]
            Cull [_Cull]
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile_local _ _FL_INSTANCED
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            CBUFFER_START(UnityPerMaterial)
                float3 uColor, uColor2, uEmissive, uEmissive2, uRim;
                float4 uParams, uParams2, uDetail, uSway, uFollow;   // uFollow.xy: the batch rides with the boat by this share of its x / z (FantasyMapView, update())
                float uRimPow, uAlpha, uSpec, _Feat;
            CBUFFER_END
            // shared per map (FantasyMapView sets them as globals)
            float uTime; float3 uSunDir, uSunCol, uAmbSky, uAmbGround, uWind, uBoat; float2 uWrapC; float uWrapT;
            float3 uFogCol, uFogSun; float uFogDen, uFogHeight;
            #define FA_F(i) ((((uint)(_Feat + 0.5)) >> (i)) & 1u)

            #if defined(_FL_INSTANCED)
                StructuredBuffer<float4x4> _FlInstMatrix;
                StructuredBuffer<float4> _FlInstColor;
            #endif

            // the converted FX_FS reads these (web frame)
            static float3 vW, vN, vL, vIC; static float2 vUv; static float vSeed; static bool gl_FrontFacing;
            #include "Generated/FantasyFxFS.hlsl"

            struct Attributes { float3 positionOS : POSITION; float3 normalOS : NORMAL; float2 uv : TEXCOORD0; uint instanceID : SV_InstanceID; };
            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 w : TEXCOORD0; float3 n : TEXCOORD1; float3 l : TEXCOORD2; float2 uv : TEXCOORD3; float3 ic : TEXCOORD4; float seed : TEXCOORD5;
            };

            Varyings Vert(Attributes IN)
            {
                Varyings o;
                float4x4 M = UNITY_MATRIX_M; float3 ic = 1; float seed = 0;
                #if defined(_FL_INSTANCED)
                    M = _FlInstMatrix[IN.instanceID]; ic = _FlInstColor[IN.instanceID].rgb;
                    seed = frac(sin(dot(float2(M._m03, -M._m23), float2(12.9898, 78.233))) * 43758.5453);   // web instanceMatrix[3].xz
                #endif
                float3 pl = float3(IN.positionOS.x, IN.positionOS.y, -IN.positionOS.z);   // web object frame
                float3 wU = mul(M, float4(IN.positionOS, 1)).xyz;
                float3x3 M3 = (float3x3)M;
                float3 s2 = float3(dot(M3._m00_m10_m20, M3._m00_m10_m20), dot(M3._m01_m11_m21, M3._m01_m11_m21), dot(M3._m02_m12_m22, M3._m02_m12_m22));
                float3 nU = normalize(mul(M3, IN.normalOS / max(s2, 1e-12)));
                float3 w = float3(wU.x, wU.y, -wU.z), n = float3(nU.x, nU.y, -nU.z);   // web world
                if (FA_F(13))   // SWAY: z < 0 hangs down from y = 0
                {
                    float h = clamp(pl.y / (abs(uSway.z) < 0.001 ? 0.001 : uSway.z), 0.0, 1.0);
                    float ph = uTime * uSway.y + seed * 6.2831;
                    float2 sw = float2(sin(ph), cos(ph * 0.83 + 1.3) * 0.7) * uSway.x;
                    sw += uWind.xz * uSway.x * (0.45 + 0.25 * sin(uTime * 0.7 + seed * 11.0)) * (1.0 + uWind.y);
                    w += float3(sw.x, 0.08 * dot(sw, sw), sw.y) * h * h;
                }
                #if defined(_FL_INSTANCED)
                    float2 fol = uFollow.xy * uBoat.xz; w.xz += fol;
                    if (uWrapT > 0.0) { float3 oU = M._m03_m13_m23; float2 oXZ = float2(oU.x, -oU.z) + fol; w.xz -= uWrapT * floor((oXZ - uWrapC) / uWrapT + 0.5); }
                #endif
                o.positionCS = mul(UNITY_MATRIX_VP, float4(w.x, w.y, -w.z, 1));
                o.w = w; o.n = n; o.l = pl; o.uv = IN.uv; o.ic = ic; o.seed = seed;
                return o;
            }

            float4 Frag(Varyings IN, bool isFront : SV_IsFrontFace) : SV_Target
            {
                vW = IN.w; vN = IN.n; vL = IN.l; vUv = IN.uv; vIC = IN.ic; vSeed = IN.seed; gl_FrontFacing = isFront;
                _glFragColor = float4(0, 0, 0, 1);
                fa_fx_main();
                float4 c = _glFragColor;
                if (any(isnan(c)) || any(isinf(c))) c = 0;
                c.rgb = toneMapping(c.rgb);
                return c;
            }
            ENDHLSL
        }
    }
    Fallback Off
}
