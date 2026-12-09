// LandmarkGlows.shader — landmarks.js's window / lamp glows (landmarks.glows: THREE.Points with a PointsMaterial: size
// 2.6, sizeAttenuation, the radial 'glow' sprite, vertex colours, additive, no depth write, night only). Drawn by
// TerrainView with Graphics.RenderPrimitives, six vertices per point from _FlGlows (Unity-frame position, linear colour).
// three's point size: gl_PointSize = size × (drawing-buffer height / 2) / view depth, a screen square; here the same
// square in clip space (half-size × w cancels in the divide). Tone-mapped as three's PointsMaterial. Not here: three's
// fog on the glows (additive: it adds the fog colour, which reads as a faint haze around each light).
Shader "FoilLab/LandmarkGlows"
{
    Properties
    {
        _Map ("Glow sprite (linear, alpha)", 2D) = "white" {}
        _Size ("Size (PointsMaterial.size)", Float) = 2.6
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" }
        Pass
        {
            Name "FoilLabLandmarkGlows"
            Tags { "LightMode" = "UniversalForward" }
            Blend SrcAlpha One
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"   // toneMapping()

            struct Glow { float3 p; float3 c; };
            StructuredBuffer<Glow> _FlGlows;
            TEXTURE2D(_Map); SAMPLER(sampler_Map);
            CBUFFER_START(UnityPerMaterial)
                float _Size;
            CBUFFER_END

            struct V { float4 positionCS : SV_POSITION; float2 uv : TEXCOORD0; float3 c : TEXCOORD1; };

            V Vert(uint id : SV_VertexID)
            {
                static const float2 K[6] = { float2(-1, -1), float2(1, -1), float2(1, 1), float2(-1, -1), float2(1, 1), float2(-1, 1) };
                Glow g = _FlGlows[id / 6];
                float2 k = K[id % 6];
                V o;
                o.positionCS = TransformWorldToHClip(g.p);
                o.positionCS.xy += k * 0.5 * _Size * float2(_ScreenParams.y / _ScreenParams.x, 1.0);
                o.uv = k * 0.5 + 0.5;
                o.c = g.c;
                return o;
            }

            float4 Frag(V i) : SV_Target
            {
                float4 t = SAMPLE_TEXTURE2D(_Map, sampler_Map, i.uv);
                return float4(toneMapping(i.c * t.rgb), t.a);
            }
            ENDHLSL
        }
    }
    Fallback Off
}
