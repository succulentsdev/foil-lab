// FwClouds.shader — clouds.js's stylized cumulus material (ShaderMaterial, fog false, toneMapped false): soft three-tone
// wrapped light between uP_cloudShade and uP_cloudLit, the cool-violet flat underside, the warm backlit rim and silver
// lining, forward scatter toward the sun and the far haze toward uP_fogHorizon (Generated/FwCloudsFS.hlsl, converted
// from the web). The meshes come from FwClouds.cs (Unity frame: z mirrored, winding reversed); vW and vN are handed
// to the converted code in the web frame, where uFwSunDir lives. three draws the mesh's object normal (no normal
// matrix), the cluster meshes are only ever translated, so this is the same.
Shader "FoilLab/FwClouds"
{
    Properties
    {
        uRim ("Rim (clouds.js uRim)", Float) = 1
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry-5" }   // renderOrder -5
        Pass
        {
            Name "FoilLabFwClouds"
            Tags { "LightMode" = "UniversalForward" }
            Cull Back

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            static float3 vW, vN;
            static float vH;
            #if !defined(SHADER_STAGE_VERTEX)
                #include "Generated/FwCloudsFS.hlsl"
            #endif

            struct A { float3 positionOS : POSITION; float3 normalOS : NORMAL; float2 uv : TEXCOORD0; };
            struct V { float4 positionCS : SV_POSITION; float3 w : TEXCOORD0; float3 n : TEXCOORD1; float h : TEXCOORD2; };

            V Vert(A v)
            {
                V o;
                float3 ws = TransformObjectToWorld(v.positionOS);
                o.w = FL_ToWeb(ws);
                o.n = FL_ToWeb(v.normalOS);
                o.h = v.uv.x;                       // aH: height in the cloud, 0 base .. 1 top
                o.positionCS = TransformWorldToHClip(ws);
                return o;
            }

            #if !defined(SHADER_STAGE_VERTEX)
            float4 Frag(V i) : SV_Target
            {
                vW = i.w; vN = i.n; vH = i.h;
                fw_clouds_fs_main();
                return _glFragColor;                // toneMapped: false
            }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
