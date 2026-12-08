// TerrainLights.shader — terrain.js's night shore lights (LIGHT_VS / LIGHT_FS: THREE.Points with size attenuation, warm
// colours, haze extinction, faint scintillation far out), each point drawn as a screen-facing quad of gl_PointSize pixels.
// TerrainView draws them with Graphics.RenderPrimitives (6 vertices a light) from _FlLights; night only, as applyMode.
// three: transparent, AdditiveBlending, no depth write, toneMapped false, fog false, renderOrder 5.
Shader "FoilLab/TerrainLights"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent+5" "IgnoreProjector" = "True" }
        Pass
        {
            Name "FoilLabTerrainLights"
            Blend One One
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            struct FL_Light { float3 pos; float size; float3 col; float phase; };   // Unity world, aSize, aColor, aPhase
            StructuredBuffer<FL_Light> _FlLights;
            float uIntensity, uHazeDensity;

            struct V2F { float4 positionCS : SV_POSITION; float3 col : TEXCOORD0; float2 c : TEXCOORD1; };

            V2F Vert(uint vid : SV_VertexID)
            {
                FL_Light l = _FlLights[vid / 6];
                const float2 corners[6] = { float2(-1, -1), float2(1, -1), float2(1, 1), float2(-1, -1), float2(1, 1), float2(-1, 1) };
                float2 cn = corners[vid % 6];
                float3 wp = l.pos;
                float dist = length(wp - _WorldSpaceCameraPos);
                float2 d = wp.xz - _WorldSpaceCameraPos.xz;
                wp.y -= dot(d, d) * (0.87 / (2.0 * 4459700.0));               // GLSL_CURVATURE
                float3 vpos = TransformWorldToView(wp);
                float4 cs = TransformWViewToHClip(vpos);
                float pxScale = _ScreenParams.y * 0.5 * abs(UNITY_MATRIX_P[1][1]);   // terrain.js uPxScale (height / 2 · P[5])
                float px = l.size * pxScale / max(-vpos.z, 1.0);
                float sz = clamp(px, 2.0, 22.0);
                float cover = min(1.0, px * px / (sz * sz) * 2.5 + 0.12);        // sub-pixel lights dim instead of shrinking
                float tw = 1.0 + 0.22 * sin(_Time.y * (2.3 + 3.1 * l.phase) + l.phase * 40.0) * smoothstep(700.0, 4000.0, dist);
                V2F o;
                o.col = l.col * uIntensity * cover * tw * exp(-dist * uHazeDensity * 0.85);
                o.c = cn;                                                        // gl_PointCoord * 2 - 1 (y flip is symmetric here)
                cs.xy += cn * sz / _ScreenParams.xy * cs.w;                      // a quad sz pixels wide
                o.positionCS = cs;
                return o;
            }

            float4 Frag(V2F i) : SV_Target
            {
                float r2 = dot(i.c, i.c);
                if (r2 > 1.0) discard;
                float a = exp(-r2 * 6.0) + 0.25 * exp(-r2 * 2.0) * (1.0 - r2);
                return float4(i.col * a, 1.0);                                  // linearToOutputTexel: display-referred, no tone mapping
            }
            ENDHLSL
        }
    }
    Fallback Off
}
