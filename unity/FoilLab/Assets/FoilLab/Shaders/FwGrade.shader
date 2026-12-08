// FwGrade.shader — post.js createGradePass, the Firewatch grade that firewatchAtmosphere.js inserts after the bloom and
// before the output pass: lift / gain, gamma, saturation, split-tone (cool shadows, warm highlights), vignette and film
// grain, all from the palette's global uniforms. Drawn by URP's Full Screen Pass Renderer Feature (After Rendering Post
// Processing, Requirements: Color; see WIRING.md), so it reads the frame after URP's Bloom, as the web's grade reads
// UnrealBloomPass's output. Like the web buffer the frame is display-referred linear (the materials tone-map).
// Not here, as on the web by default: the grade's radial shafts and sun halo (uSunOn is 0 unless ?gradesun=1: the 1000 m
// projection lies past the near far plane) and the optional .cube LUT (no palette look names one).
// uFwGrade (FirewatchView): 0 pass-through (Firewatch off), 1 this grade (desktop: it runs by night too, as the composer
// keeps the pass), 2 phones: no composer there (the grade runs on the palette colours, palette.js setCpuGrade), only
// the CSS vignette overlay (radial-gradient black, 45 % -> 100 %, opacity min(1, vignette x 1.6), by day), composited
// as the browser does, on sRGB values.
Shader "FoilLab/FwGrade"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" }
        ZWrite Off ZTest Always Blend Off Cull Off
        Pass
        {
            Name "FoilLabFwGrade"
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.core/Runtime/Utilities/Blit.hlsl"

            float uFwGrade, uFwTime, uFwCssVignette;
            float3 uP_gradeLift, uP_gradeGain, uP_gradeShadow, uP_gradeHighlight;
            float uP_gamma, uP_saturation, uP_gradeAmount, uP_vignette, uP_grain;

            float4 Frag(Varyings i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float2 vUv = i.texcoord;
                float3 c = SAMPLE_TEXTURE2D_X(_BlitTexture, sampler_LinearClamp, vUv).rgb;
                if (uFwGrade < 0.5) return float4(c, 1.0);
                if (uFwGrade > 1.5)
                {   // the phone's CSS overlay: ellipse farthest-corner, so r = 1 at the corners
                    float2 e = (vUv - 0.5) * 2.0;
                    float a = saturate((length(e) * 0.70710678 - 0.45) / 0.55) * uFwCssVignette;
                    return float4(SRGBToLinear(LinearToSRGB(saturate(c)) * (1.0 - a)), 1.0);
                }
                // lift / gamma / gain
                c = c * uP_gradeGain + uP_gradeLift * (1.0 - c);
                c = pow(max(c, 0.0), (float3)(1.0 / max(uP_gamma, 0.01)));
                // saturation, then split-tone (cool shadows, warm highlights)
                float l = dot(c, float3(0.2126, 0.7152, 0.0722));
                c = lerp((float3)l, c, uP_saturation);
                c = lerp(c, c * uP_gradeShadow * 3.0, (1.0 - smoothstep(0.0, 0.25, l)) * uP_gradeAmount);
                c = lerp(c, c * uP_gradeHighlight * 1.1, smoothstep(0.3, 0.9, l) * uP_gradeAmount);
                float2 q = vUv - 0.5; c *= 1.0 - uP_vignette * smoothstep(0.25, 0.8, dot(q, q) * 2.0);
                float gn = frac(sin(dot(floor(i.positionCS.xy) + frac(uFwTime * 7.13) * 97.0, float2(12.9898, 78.233))) * 43758.5453) - 0.5;
                c += gn * uP_grain * (1.0 - 0.5 * clamp(dot(c, float3(0.3, 0.55, 0.15)), 0.0, 1.0));
                return float4(c, 1.0);
            }
            ENDHLSL
        }
    }
    Fallback Off
}
