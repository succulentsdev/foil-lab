// FantasyTrail.shader — materials.js trailMaterial for Unity: the boat's Kelvin-V wake ribbon (foam / glow / rainbow / gold). The mesh is FantasyMapView's
// (positions in Unity space, uv0 = (age, side), uv1 = (half-width, metres behind the boat)); the fragment stage is the web GLSL converted by build_fantasy_shaders.sh.
Shader "FoilLab/FantasyTrail"
{
    Properties
    {
        uColA ("Colour A", Vector) = (1, 1, 1, 1)
        uColB ("Colour B", Vector) = (1, 1, 1, 1)
        uMode ("Mode", Float) = 0
        uBright ("Brightness", Float) = 1
        _Additive ("Additive", Float) = 0
        [HideInInspector] _SrcBlend ("Src", Float) = 5
        [HideInInspector] _DstBlend ("Dst", Float) = 10
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent+3" }
        Pass
        {
            Name "FantasyTrail"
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
                float3 uColA, uColB; float uMode, uBright, _Additive;
            CBUFFER_END
            float uTime; float3 uSunDir; float3 uFogCol, uFogSun; float uFogDen, uFogHeight;
            #define FA_F(i) (_Additive > 0.5)   // only ADDITIVE (bit 26) is tested in this stage
            static float vAge, vSide, vHalf, vDist; static float3 vW;
            #include "Generated/FantasyTrailFS.hlsl"

            struct Attributes { float3 positionOS : POSITION; float2 uv0 : TEXCOORD0; float2 uv1 : TEXCOORD1; };
            struct Varyings { float4 positionCS : SV_POSITION; float3 w : TEXCOORD0; float4 a : TEXCOORD1; };

            Varyings Vert(Attributes IN)
            {
                Varyings o;
                o.positionCS = TransformObjectToHClip(IN.positionOS);
                o.w = float3(IN.positionOS.x, IN.positionOS.y, -IN.positionOS.z);   // web frame
                o.a = float4(IN.uv0, IN.uv1);
                return o;
            }

            float4 Frag(Varyings IN) : SV_Target
            {
                vW = IN.w; vAge = IN.a.x; vSide = IN.a.y; vHalf = IN.a.z; vDist = IN.a.w;
                _glFragColor = float4(0, 0, 0, 1);
                fa_trail_main();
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
