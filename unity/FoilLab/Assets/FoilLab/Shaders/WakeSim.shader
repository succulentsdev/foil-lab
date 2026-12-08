// WakeSim.shader — one substep of wakefield.js's GPU wake simulation (SIM_FS, converted by unity/tools/glsl2hlsl.py):
// a damped 2D wave equation driven by moving pressure sources, with foam (B) and bubbles (A) deposited and fading.
// WakeFieldView blits it ping-pong between two ARGBHalf targets, 90 Hz substeps, uniforms set per substep as globals
// in a command buffer. Texels are addressed from the blit's uv (floor(uv N) + 0.5 = three's gl_FragCoord in a
// render target), so source, destination and the water's sampling share one convention on every graphics API.
Shader "Hidden/FoilLab/WakeSim"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" }
        Pass
        {
            Name "FoilLabWakeSim"
            ZTest Always ZWrite Off Cull Off Blend Off

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex FL_WakeVert
            #pragma fragment FL_WakeFrag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            struct FL_WakeAttributes { float4 positionOS : POSITION; float2 uv : TEXCOORD0; };
            struct FL_WakeV2F { float4 positionCS : SV_POSITION; float2 uv : TEXCOORD0; };

            #if defined(SHADER_STAGE_VERTEX)
                FL_WakeV2F FL_WakeVert(FL_WakeAttributes IN)
                {
                    FL_WakeV2F o;
                    o.positionCS = TransformObjectToHClip(IN.positionOS.xyz);   // Blit's full-screen quad
                    o.uv = IN.uv;
                    return o;
                }
            #else
                #include "Generated/WakeSimFS.hlsl"

                float4 FL_WakeFrag(FL_WakeV2F i) : SV_Target
                {
                    _glFragCoord = float4(floor(i.uv * uN) + 0.5, 0.5, 1.0);
                    wake_fs_main();
                    return _glFragColor;
                }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
