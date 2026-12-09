// FantasyParticles.shader — materials.js particleMaterial for Unity: the wind-borne motes / sparks / flakes / petals / streaks. Points become camera-facing quads
// (six vertices an instance of the buffer, as TerrainLights): _FaPt = (web position xyz, life), _FaSeed = per-particle seed. Size in pixels as the web's gl_PointSize:
// clamp(uSize * uPixel * (0.6 + 0.8 seed) / depth, 1, 64). The fragment stage is the web GLSL converted by build_fantasy_shaders.sh (shape 0..4, fog).
Shader "FoilLab/FantasyParticles"
{
    Properties
    {
        uColA ("Colour A", Vector) = (1, 1, 1, 1)
        uColB ("Colour B", Vector) = (1, 1, 1, 1)
        uSize ("Size", Float) = 1
        uPixel ("Pixels per unit at 1 m", Float) = 600
        uShape ("Shape", Float) = 0
        uBright ("Brightness", Float) = 1
        _Additive ("Additive", Float) = 1
        [HideInInspector] _SrcBlend ("Src", Float) = 5
        [HideInInspector] _DstBlend ("Dst", Float) = 1
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent+4" }
        Pass
        {
            Name "FantasyParticles"
            Tags { "LightMode" = "UniversalForward" }
            Blend [_SrcBlend] [_DstBlend]
            ZWrite Off
            Cull Off
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            CBUFFER_START(UnityPerMaterial)
                float3 uColA, uColB; float uSize, uPixel, uShape, uBright, _Additive;
            CBUFFER_END
            float uTime; float3 uSunDir; float3 uFogCol, uFogSun; float uFogDen, uFogHeight;
            #define FA_F(i) (_Additive > 0.5)   // only ADDITIVE (bit 26) is tested in this stage
            StructuredBuffer<float4> _FaPt;
            StructuredBuffer<float> _FaSeed;
            static float vSeed, vLife; static float3 vW;
            #include "Generated/FantasyParticleFS.hlsl"

            struct Varyings { float4 positionCS : SV_POSITION; float3 w : TEXCOORD0; float2 corner : TEXCOORD1; float seed : TEXCOORD2; float life : TEXCOORD3; };

            Varyings Vert(uint vid : SV_VertexID)
            {
                static const float2 C[6] = { float2(-1, -1), float2(1, -1), float2(1, 1), float2(-1, -1), float2(1, 1), float2(-1, 1) };
                uint id = vid / 6; float2 c = C[vid % 6];
                float4 d = _FaPt[id]; float seed = _FaSeed[id];
                float3 wU = float3(d.x, d.y, -d.z);   // web -> Unity
                float4 cs = mul(UNITY_MATRIX_VP, float4(wU, 1));
                float depth = max(-mul(UNITY_MATRIX_V, float4(wU, 1)).z, 0.5);
                float px = clamp(uSize * uPixel * (0.6 + 0.8 * seed) / depth, 1.0, 64.0);
                cs.xy += c * (px / _ScreenParams.xy) * 2.0 * cs.w * float2(1, _ProjectionParams.x);
                Varyings o; o.positionCS = cs; o.w = float3(d.x, d.y, d.z); o.corner = c * 0.5 + 0.5; o.seed = seed; o.life = d.w;
                return o;
            }

            float4 Frag(Varyings IN) : SV_Target
            {
                vW = IN.w; vSeed = IN.seed; vLife = IN.life; _glPointCoord = float2(IN.corner.x, 1.0 - IN.corner.y);
                _glFragColor = float4(0, 0, 0, 1);
                fa_particle_main();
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
