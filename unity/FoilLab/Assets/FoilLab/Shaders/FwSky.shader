// FwSky.shader — sky.js, the Firewatch gradient dome: below-horizon / horizon / mid / zenith stops, the wide sun glow and
// big soft disc, the horizon haze band that meets the fog's far end, faint cirrus wisps near the zenith. Colours are the
// palette's global uniforms (Palette.Upload, linear). three draws it toneMapped:false at the far plane (p.xyww); so here.
// Directions are taken in the web frame (z mirrored), where the sun direction and the wisps' noise live.
Shader "FoilLab/FwSky"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Background" "Queue" = "Background" "PreviewType" = "Skybox" }
        Pass
        {
            Name "FoilLabFwSky"
            Tags { "LightMode" = "UniversalForward" }
            ZWrite Off
            Cull Front

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            float3 uFwSunDir;
            float3 uP_skyZenith, uP_skyMid, uP_skyHorizon, uP_skyBelow, uP_sunColor, uP_sunGlow, uP_fogHorizon, uP_cloudLit;

            struct A { float3 positionOS : POSITION; };
            struct V { float4 positionCS : SV_POSITION; float3 dirWS : TEXCOORD0; };

            V Vert(A v)
            {
                V o;
                float3 ws = TransformObjectToWorld(v.positionOS);
                o.dirWS = ws - _WorldSpaceCameraPos;
                o.positionCS = TransformWorldToHClip(ws);
                #if UNITY_REVERSED_Z
                    o.positionCS.z = o.positionCS.w * 1.0e-6;   // p.xyww: on the far plane
                #else
                    o.positionCS.z = o.positionCS.w * 0.999999;
                #endif
                return o;
            }

            float h21(float2 p) { return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
            float vnoise(float2 p) { float2 i = floor(p), f = frac(p), u = f * f * (3.0 - 2.0 * f); return lerp(lerp(h21(i), h21(i + float2(1, 0)), u.x), lerp(h21(i + float2(0, 1)), h21(i + float2(1, 1)), u.x), u.y); }

            float4 Frag(V i) : SV_Target
            {
                float3 d = normalize(float3(i.dirWS.x, i.dirWS.y, -i.dirWS.z));   // web frame
                float y = d.y;
                float3 col = lerp(uP_skyHorizon, uP_skyMid, smoothstep(0.0, 0.28, y));
                col = lerp(col, uP_skyZenith, smoothstep(0.22, 0.75, y));
                col = lerp(col, uP_skyBelow, smoothstep(0.0, -0.08, y));
                float s = max(dot(d, uFwSunDir), 0.0);
                float glow = pow(s, 6.0) * 0.45 + pow(s, 40.0) * 0.5;
                col += uP_sunGlow * glow * (1.0 - smoothstep(0.0, 0.6, y) * 0.5);
                col = lerp(col, uP_sunGlow * 1.8 + uP_sunColor * 0.4, smoothstep(0.9985, 0.9992, s));
                col = lerp(col, uP_fogHorizon, (1.0 - smoothstep(0.0, 0.06, abs(y - 0.01))) * 0.55);
                float cirY = smoothstep(0.42, 0.88, y);
                float2 cUV = d.xz / max(d.y, 0.05) * 0.00014;
                float wisp = vnoise(cUV * 7.0) * vnoise(cUV * 18.0 + float2(1.3, 0.7));
                wisp = smoothstep(0.28, 0.58, wisp) * cirY * 0.14;
                col = lerp(col, uP_cloudLit * 0.88 + uP_skyZenith * 0.12, wisp);
                return float4(col, 1.0);
            }
            ENDHLSL
        }
    }
    Fallback Off
}
