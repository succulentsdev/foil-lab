// FineSpray.shader — wake.js's fine foil spray (FINE_VS / FINE_FS, converted by unity/tools/glsl2hlsl.py): ballistic
// droplets with drag, soft round sprites lit by the sun or moon with forward scattering. three draws THREE.Points;
// URP has no point size, so FineSprayView gives each droplet four vertices (corner in TEXCOORD2) and this wrapper
// expands the point into a quad of gl_PointSize pixels, with gl_PointCoord from the corner.
// The converted code sizes points with projectionMatrix[1][1]; Unity flips that matrix when it renders into a texture
// (_ProjectionParams.x = -1), so the code runs with the flip taken out and the clip position gets it back after.
// three: transparent, NormalBlending, no depth write, renderOrder 11.
Shader "FoilLab/FineSpray"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent+11" "IgnoreProjector" = "True" }
        Pass
        {
            Name "FoilLabFineSpray"
            Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex FL_FineVert
            #pragma fragment FL_FineFrag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Generated/FineVaryings.hlsl"

            #if defined(SHADER_STAGE_VERTEX)
                static float4x4 FL_ProjNoFlip;
                #undef projectionMatrix
                #define projectionMatrix FL_ProjNoFlip
                #include "Generated/FineVS.hlsl"

                // web frame: position (birth point), aVel (m/s), aP = (birth time, life, size m, brightness), corner ±1
                struct FL_FineAttributes { float3 positionOS : POSITION; float3 aVel : TEXCOORD0; float4 aP : TEXCOORD1; float2 corner : TEXCOORD2; };

                FL_FINE_V2F FL_FineVert(FL_FineAttributes IN, out float2 corner : TEXCOORD7)
                {
                    FL_ProjNoFlip = UNITY_MATRIX_P;
                    FL_ProjNoFlip[1] *= _ProjectionParams.x;   // row 1 is clip y
                    position = IN.positionOS;
                    aVel = IN.aVel; aP = IN.aP;
                    fine_vs_main();
                    _glPosition.y *= _ProjectionParams.x;
                    // a gl_PointSize-pixel square round the point: ±ps/2 px = ±ps / screen in NDC
                    _glPosition.xy += IN.corner * (_glPointSize / _ScreenParams.xy) * _glPosition.w;
                    FL_FINE_V2F o = (FL_FINE_V2F)0;
                    FL_FINE_Pack(o);
                    o.positionCS = _glPosition;
                    corner = IN.corner;
                    return o;
                }
            #else
                #include "Generated/FineFS.hlsl"

                float4 FL_FineFrag(FL_FINE_V2F i, float2 corner : TEXCOORD7) : SV_Target
                {
                    FL_FINE_Unpack(i);
                    _glFragCoord = i.positionCS;
                    _glPointCoord = corner * 0.5 + 0.5;
                    fine_fs_main();
                    return _glFragColor;
                }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
