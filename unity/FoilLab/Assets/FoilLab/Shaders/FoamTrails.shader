// FoamTrails.shader — wake.js's long foam trails (TRAIL_VS / TRAIL_FS as env.js builds them, converted by
// unity/tools/glsl2hlsl.py): a ribbon per hull stern and piercing strut, riding the shared Gerstner surface, lace foam
// that splits into the Kelvin V and dissolves. FoamTrailsView fills the mesh every frame with web-frame world positions
// (the shader uses them as they are, as three's does: no model matrix), so the mesh transform is irrelevant.
// three: transparent, NormalBlending, DoubleSide, no depth write, polygon offset (-2, -4), renderOrder -8.
Shader "FoilLab/FoamTrails"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent-8" "IgnoreProjector" = "True" }
        Pass
        {
            Name "FoilLabFoamTrails"
            Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
            ZWrite Off
            Cull Off
            Offset -2, -4

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex FL_TrailVert
            #pragma fragment FL_TrailFrag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Generated/TrailVaryings.hlsl"

            #if defined(SHADER_STAGE_VERTEX)
                #include "Generated/TrailVS.hlsl"

                // web frame already: position (x, 0, z), aA = (across u, along m, half width m, seed),
                // aB = (age s, life s, strength, kind)
                struct FL_TrailAttributes { float3 positionOS : POSITION; float4 aA : TEXCOORD0; float4 aB : TEXCOORD1; };

                FL_TRAIL_V2F FL_TrailVert(FL_TrailAttributes IN)
                {
                    position = IN.positionOS;
                    aA = IN.aA; aB = IN.aB;
                    trail_vs_main();
                    FL_TRAIL_V2F o = (FL_TRAIL_V2F)0;
                    FL_TRAIL_Pack(o);
                    o.positionCS = _glPosition;
                    return o;
                }
            #else
                #include "Generated/TrailFS.hlsl"

                float4 FL_TrailFrag(FL_TRAIL_V2F i) : SV_Target
                {
                    FL_TRAIL_Unpack(i);
                    _glFragCoord = i.positionCS;
                    trail_fs_main();
                    return _glFragColor;
                }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
