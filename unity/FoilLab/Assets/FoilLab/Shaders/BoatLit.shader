// BoatLit.shader — three's MeshStandardMaterial as the web build lights the boats: URP PBR for the sun / moon (its
// intensity carries three's 1/π) and the environment (SH × envMapIntensity), plus env.js's HemisphereLight fill
// (getHemisphereLightIrradiance: mix(ground, sky, 0.5·n.y + 0.5) × intensity, through BRDF_Lambert = albedo / π), then
// three's per-material tone mapping (FoilLabGlslCompat toneMapping: AgX by day, ACES at night, as EnvironmentView sets).
// EnvironmentView sets the fill globally per mode (_FlHemiSky / _FlHemiGround, linear × intensity).
Shader "FoilLab/BoatLit"
{
    Properties
    {
        _BaseColor ("Colour (linear)", Color) = (1, 1, 1, 1)
        _BaseMap ("Albedo (sRGB)", 2D) = "white" {}
        _Roughness ("Roughness (three)", Range(0, 1)) = 0.5
        _Metalness ("Metalness", Range(0, 1)) = 0
        _EnvIntensity ("Env map intensity", Range(0, 2)) = 1
        _Wet ("Waterline band (m), darkening (1 = none)", Vector) = (0.09, 1, 0, 0)
        [Toggle] _VertexColors ("Vertex colours (linear, multiply the albedo)", Float) = 0
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull", Float) = 2
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }
        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }
            Cull [_Cull]

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Include/FoilLabBoatPatch.hlsl"

            CBUFFER_START(UnityPerMaterial)
                float4 _BaseColor, _BaseMap_ST, _Wet;
                float _Roughness, _Metalness, _EnvIntensity, _Cull, _VertexColors;
            CBUFFER_END
            TEXTURE2D(_BaseMap); SAMPLER(sampler_BaseMap);
            float3 _FlHemiSky, _FlHemiGround;

            struct Attributes { float3 positionOS : POSITION; float3 normalOS : NORMAL; float2 uv : TEXCOORD0; float4 color : COLOR; };
            struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float2 uv : TEXCOORD2; float3 vcol : TEXCOORD3; };

            Varyings Vert(Attributes IN)
            {
                Varyings o;
                o.positionWS = TransformObjectToWorld(IN.positionOS);
                o.positionCS = TransformWorldToHClip(o.positionWS);
                o.normalWS = TransformObjectToWorldNormal(IN.normalOS);
                o.uv = TRANSFORM_TEX(IN.uv, _BaseMap);
                o.vcol = _VertexColors > 0.5 ? IN.color.rgb : float3(1, 1, 1);
                return o;
            }

            float4 Frag(Varyings i, bool front : SV_IsFrontFace) : SV_Target
            {
                float3 n = normalize(i.normalWS); n = front ? n : -n;
                float3 albedo = _BaseColor.rgb * i.vcol * SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, i.uv).rgb;
                InputData d = (InputData)0;
                d.positionWS = i.positionWS;
                d.positionCS = i.positionCS;
                d.normalWS = n;
                d.viewDirectionWS = GetWorldSpaceNormalizeViewDir(i.positionWS);
                d.shadowCoord = TransformWorldToShadowCoord(i.positionWS);
                d.bakedGI = SampleSH(n);
                d.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                d.shadowMask = 1;
                SurfaceData s = (SurfaceData)0;
                s.albedo = albedo; s.metallic = _Metalness; s.smoothness = 1 - _Roughness; s.occlusion = _EnvIntensity; s.alpha = 1;
                float3 c = UniversalFragmentPBR(d, s).rgb;
                float3 hemi = lerp(_FlHemiGround, _FlHemiSky, 0.5 * n.y + 0.5);    // getHemisphereLightIrradiance
                c += hemi * albedo * (1.0 - _Metalness) * INV_PI;                   // RE_IndirectDiffuse: × BRDF_Lambert
                float wk; float3 dif = albedo * (1.0 - _Metalness), spc = lerp(0.04.xxx, albedo, _Metalness);
                c += BoatPatchAdd(i.positionWS, n, d.viewDirectionWS, dif, spc, _Wet.xy, wk);   // boat.js patchBounce
                c *= wk;
                return float4(toneMapping(c), 1.0);
            }
            ENDHLSL
        }
        UsePass "Universal Render Pipeline/Lit/ShadowCaster"
        UsePass "Universal Render Pipeline/Lit/DepthOnly"
    }
    Fallback Off
}
