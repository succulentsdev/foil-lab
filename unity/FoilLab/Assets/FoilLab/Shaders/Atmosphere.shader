// Atmosphere.shader — atmosphere.js's day sky: three r160's Sky (Preetham) as atmosphere.js patches it (lifted optical
// depth, chroma re-expansion, stylised gradient, cumulus + cirrus, horizon haze), converted by unity/tools/glsl2hlsl.py.
//  - default: the visible dome (EnvironmentView's AtmosphereDome), tone-mapped like three's material (AgX by day)
//  - _FL_ATM_BAKE: atmosphere.js's environment-bake material (no sun disc, lake-teal ground, coarser cloud LOD, raw
//    radiance). EnvironmentView sets it as RenderSettings.skybox, so Unity's environment probe stands in for the PMREM.
//  - _FL_ATM_LOW: atmosphere.js quality 'low' (3 cloud octaves, no domain warp / sun sample)
// Both variants work from the view direction (as the web dome, centred on its camera, and the bake cube round the
// PMREM camera do), so the same shader serves a camera-following mesh and Unity's skybox draw.
Shader "FoilLab/Atmosphere"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Background" "Queue" = "Background" "PreviewType" = "Skybox" }

        Pass
        {
            Name "FoilLabAtmosphere"
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex FL_AtmVert
            #pragma fragment FL_AtmFrag
            #pragma shader_feature_local _FL_ATM_BAKE
            #pragma shader_feature_local _FL_ATM_LOW

            #if defined(_FL_ATM_LOW)
                #define ATM_CLOUD_OCT 3
                #define ATM_CLOUD_CHEAP
            #else
                #define ATM_CLOUD_OCT 5
            #endif

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Generated/AtmSkyVaryings.hlsl"

            #if defined(SHADER_STAGE_VERTEX)
                #include "Generated/AtmSkyVS.hlsl"

                struct FL_AtmAttributes { float3 positionOS : POSITION; };

                FL_ATM_V2F FL_AtmVert(FL_AtmAttributes IN)
                {
                    position = FL_ToWeb(IN.positionOS);
                    atm_vs_main();
                    // the web dome is centred on its camera (atmosphere.update) and the bake cube on the PMREM camera:
                    // vWorldPosition - cameraPosition is the view direction. Rebuild it from the mesh direction, 10 km out,
                    // so neither the mesh size nor Unity's skybox transform matters.
                    float3 dirW = FL_ToWeb(normalize(mul((float3x3)UNITY_MATRIX_M, IN.positionOS)));
                    vWorldPosition = cameraPosition + dirW * 1.0e4;
                    // three: gl_Position.z = gl_Position.w (the far plane); kept just inside it on every platform
                    #if UNITY_REVERSED_Z
                        _glPosition.z = _glPosition.w * 1.0e-4;
                    #else
                        _glPosition.z = _glPosition.w * 0.9999;
                    #endif
                    FL_ATM_V2F o = (FL_ATM_V2F)0;
                    FL_ATM_Pack(o);
                    o.positionCS = _glPosition;
                    return o;
                }
            #else
                #if defined(_FL_ATM_BAKE)
                    #include "Generated/AtmBakeFS.hlsl"
                #else
                    #include "Generated/AtmSkyFS.hlsl"
                #endif

                float4 FL_AtmFrag(FL_ATM_V2F i) : SV_Target
                {
                    FL_ATM_Unpack(i);
                    _glFragCoord = i.positionCS;
                    atm_fs_main();
                    return _glFragColor;
                }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
