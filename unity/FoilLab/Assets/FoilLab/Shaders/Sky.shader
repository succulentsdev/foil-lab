// Sky.shader — the web build's procedural sky dome (env.js SKY_VS / SKY_FS: gradient, horizon haze, far-shore ridges,
// moon or sun disc and halo), converted by unity/tools/glsl2hlsl.py. Drawn first, at the far plane, from inside.
Shader "FoilLab/Sky"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Background" "Queue" = "Background" "PreviewType" = "Skybox" }

        Pass
        {
            Name "FoilLabSky"
            Tags { "LightMode" = "UniversalForward" }
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex FL_SkyVert
            #pragma fragment FL_SkyFrag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Generated/SkyVaryings.hlsl"

            #if defined(SHADER_STAGE_VERTEX)
                #include "Generated/SkyVS.hlsl"

                struct FL_SkyAttributes { float3 positionOS : POSITION; };

                FL_SKY_V2F FL_SkyVert(FL_SkyAttributes v)
                {
                    position = FL_ToWeb(v.positionOS);
                    sky_vs_main();
                    // three keeps the dome just inside the far plane with z = 0.9999 w (GL depth); match it on every platform
                    #if UNITY_REVERSED_Z
                        _glPosition.z = _glPosition.w * 1.0e-4;
                    #else
                        _glPosition.z = _glPosition.w * 0.9999;
                    #endif
                    FL_SKY_V2F o = (FL_SKY_V2F)0;
                    FL_SKY_Pack(o);
                    o.positionCS = _glPosition;
                    return o;
                }
            #else
                #include "Generated/SkyFS.hlsl"

                float4 FL_SkyFrag(FL_SKY_V2F i) : SV_Target
                {
                    FL_SKY_Unpack(i);
                    _glFragCoord = i.positionCS;
                    sky_fs_main();
                    return _glFragColor;
                }
            #endif
            ENDHLSL
        }
    }
    Fallback Off
}
