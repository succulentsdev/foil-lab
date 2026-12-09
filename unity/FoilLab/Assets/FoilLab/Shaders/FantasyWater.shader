// FantasyWater.shader — materials.js waterMaterial for Unity (phase 7d-2b): a polar grid round the camera displaced by the boat's own 14 Gerstner components
// (uWaveA / uWaveB, WaveModel.FillUniforms), shaded per map. The fragment stage is the web GLSL converted by unity/tools/build_fantasy_shaders.sh
// (Generated/FantasyWaterFS.hlsl); the vertex stage is WATER_VS by hand. Web frame (z mirrored) as the other converted shaders. Not ported: the planar mirror
// (uMirror stays 0: the sky reflection only) — runtime.js renders the scene into reflRT for the maps that ask for it.
Shader "FoilLab/FantasyWater"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent-1" }
        Pass
        {
            Name "FantasyWater"
            Tags { "LightMode" = "UniversalForward" }
            Blend SrcAlpha OneMinusSrcAlpha
            ZWrite On
            Cull Off
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            float uTime;   // the converted stage declares the rest (waves, colours, sky, fog)
            static float3 vW; static float vR; static float4 vRefl;
            float2 uCenter; float uDispFade; float4x4 uReflMatrix;
            #include "Generated/FantasyWaterFS.hlsl"

            struct Attributes { float3 positionOS : POSITION; };
            struct Varyings { float4 positionCS : SV_POSITION; float3 w : TEXCOORD0; float r : TEXCOORD1; };

            Varyings Vert(Attributes IN)
            {
                Varyings o;
                float3 p = float3(IN.positionOS.x, 0, -IN.positionOS.z);   // the grid is built in the web frame, z mirrored with the mesh
                float2 xz = p.xz + uCenter; float r = length(p.xz);
                float fade = 1.0 - smoothstep(uDispFade * 0.4, uDispFade, r);
                float3 d = 0;
                [loop] for (int i = 0; i < 14; i++)
                {
                    float4 A = uWaveA[i], B = uWaveB[i]; if (B.x <= 0.0) continue;
                    float th = A.z * dot(A.xy, xz) - A.w * uWaveT + B.z; float s = sin(th), c = cos(th);
                    d.x -= B.y * A.x * s; d.z -= B.y * A.y * s; d.y += B.x * c;
                }
                float3 w = float3(xz.x, 0.0, xz.y) + d * fade;
                o.w = w; o.r = r;
                o.positionCS = mul(UNITY_MATRIX_VP, float4(w.x, w.y, -w.z, 1));
                return o;
            }

            float4 Frag(Varyings IN) : SV_Target
            {
                vW = IN.w; vR = IN.r; vRefl = mul(uReflMatrix, float4(IN.w, 1.0));
                _glFragColor = float4(0, 0, 0, 1);
                fa_water_main();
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
