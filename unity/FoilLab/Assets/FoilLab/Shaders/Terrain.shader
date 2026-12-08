// Terrain.shader — first pass at terrain.js's ground / tree / lakebed / underwater materials (MeshStandardMaterial with
// vertex colours) on URP's PBR lighting, for the meshes TerrainView loads from the createTerrain() bake.
// Ported from terrain.js now: vertex colour × material colour × instance colour (linear, as three), roughness / metalness,
// the earth-curvature drop (GLSL_CURVATURE, k = 0.13, applied after the model matrix as VS_PROJECT does), the night
// light scale (FS_LIGHTSCALE: outgoing light × uLightScale), sun shadows, flat shading for the rocks.
// Not yet (Phase 3b-3b-2 / 3b-3b-3b, from terrain.js's patch snippets through glsl2hlsl.py): FS_GROUND / FS_DETAIL / FS_ORTHO ground
// layers, the canopy normals and TREE_LIGHT, FS_HAZE / FS_FOG aerial perspective, kelp / bush sway, rock caustics.
//
// Instanced meshes (_FL_INSTANCED): TerrainView draws them with Graphics.RenderMeshPrimitives; the instance's Unity-frame
// object-to-world matrix and colour come from _FlInstMatrix / _FlInstColor[SV_InstanceID] (the group transform folded in).
Shader "FoilLab/Terrain"
{
    Properties
    {
        _BaseColor ("Colour (three material.color, linear)", Color) = (1, 1, 1, 1)
        _Roughness ("Roughness", Range(0, 1)) = 0.96
        _Metalness ("Metalness", Range(0, 1)) = 0
        _EnvIntensity ("Env map intensity", Range(0, 2)) = 0.5
        _LightScale ("Light scale (uLightScale: night 0.07, day 1)", Float) = 1
        _VertexColors ("Use vertex colours", Float) = 1
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull (three FrontSide = Back)", Float) = 2
        [Toggle(_FL_INSTANCED)] _Instanced ("Instanced", Float) = 0
        [Toggle(_FL_FLAT)] _Flat ("Flat shading", Float) = 0
    }

    HLSLINCLUDE
    #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

    CBUFFER_START(UnityPerMaterial)
        float4 _BaseColor;
        float _Roughness, _Metalness, _EnvIntensity, _LightScale, _VertexColors, _Cull;
    CBUFFER_END

    #if defined(_FL_INSTANCED)
        StructuredBuffer<float4x4> _FlInstMatrix;
        StructuredBuffer<float4> _FlInstColor;
    #endif

    // terrain.js GLSL_CURVATURE: EARTH_RADIUS_WORLD = 6371000 × WORLD_SCALE (0.7)
    #define FL_EARTH_RADIUS_WORLD 4459700.0
    float FL_CurvatureDrop(float3 worldPos, float3 camPos)
    {
        float2 d = worldPos.xz - camPos.xz;
        return dot(d, d) * (0.87 / (2.0 * FL_EARTH_RADIUS_WORLD));
    }

    struct FL_TerrainAttributes
    {
        float3 positionOS : POSITION;
        float3 normalOS : NORMAL;
        float4 color : COLOR;
        uint instanceID : SV_InstanceID;
    };

    // object -> world (Unity frame) position, normal and the instance tint
    void FL_TerrainWorld(FL_TerrainAttributes IN, out float3 posWS, out float3 nrmWS, out float3 tint)
    {
        tint = 1;
        #if defined(_FL_INSTANCED)
            float4x4 M = _FlInstMatrix[IN.instanceID];
            posWS = mul(M, float4(IN.positionOS, 1)).xyz;
            float3x3 M3 = (float3x3)M;
            float3 s2 = float3(dot(M3._m00_m10_m20, M3._m00_m10_m20), dot(M3._m01_m11_m21, M3._m01_m11_m21), dot(M3._m02_m12_m22, M3._m02_m12_m22));
            nrmWS = normalize(mul(M3, IN.normalOS / max(s2, 1e-12)));   // inverse transpose of R·S
            tint = _FlInstColor[IN.instanceID].rgb;
        #else
            posWS = TransformObjectToWorld(IN.positionOS);
            nrmWS = TransformObjectToWorldNormal(IN.normalOS);
        #endif
    }
    ENDHLSL

    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }

        Pass
        {
            Name "FoilLabTerrainLit"
            Tags { "LightMode" = "UniversalForward" }
            Cull [_Cull]

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile_local _ _FL_INSTANCED
            #pragma multi_compile_local _ _FL_FLAT
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #pragma multi_compile _ _ADDITIONAL_LIGHTS_VERTEX _ADDITIONAL_LIGHTS

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"   // toneMapping(): three tone-maps per material

            struct V2F
            {
                float4 positionCS : SV_POSITION;
                float3 posWS : TEXCOORD0;       // before the curvature drop (lighting and shadows use the true surface)
                float3 nrmWS : TEXCOORD1;
                float3 albedo : TEXCOORD2;
            };

            V2F Vert(FL_TerrainAttributes IN)
            {
                V2F o;
                float3 posWS, nrmWS, tint;
                FL_TerrainWorld(IN, posWS, nrmWS, tint);
                float3 vc = _VertexColors > 0.5 ? IN.color.rgb : 1;
                o.albedo = _BaseColor.rgb * vc * tint;
                o.posWS = posWS; o.nrmWS = nrmWS;
                float3 drawn = posWS; drawn.y -= FL_CurvatureDrop(posWS, _WorldSpaceCameraPos);
                o.positionCS = TransformWorldToHClip(drawn);
                return o;
            }

            float4 Frag(V2F i, bool front : SV_IsFrontFace) : SV_Target
            {
                float3 n = normalize(i.nrmWS);
                #if defined(_FL_FLAT)
                    n = normalize(cross(ddy(i.posWS), ddx(i.posWS)));
                #else
                    n = front ? n : -n;   // three's DoubleSide flips back-face normals
                #endif
                InputData d = (InputData)0;
                d.positionWS = i.posWS;
                d.normalWS = n;
                d.viewDirectionWS = SafeNormalize(GetWorldSpaceViewDir(i.posWS));
                d.shadowCoord = TransformWorldToShadowCoord(i.posWS);
                d.bakedGI = SampleSH(n) * _EnvIntensity;
                d.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                d.shadowMask = 1;
                SurfaceData s = (SurfaceData)0;
                s.albedo = i.albedo;
                s.metallic = _Metalness;
                s.smoothness = 1 - _Roughness;
                s.occlusion = 1;
                s.alpha = 1;
                float4 c = UniversalFragmentPBR(d, s);
                c.rgb *= _LightScale;   // FS_LIGHTSCALE (no emissive here)
                return float4(toneMapping(c.rgb), 1);   // <tonemapping_fragment>, as TerrainGround (haze / fog: 3b-3b-3b)
            }
            ENDHLSL
        }

        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            ZWrite On ZTest LEqual ColorMask 0
            Cull Off   // terrain.js treeMat.shadowSide = DoubleSide (crowns are open shells)

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex VertShadow
            #pragma fragment FragNull
            #pragma multi_compile_local _ _FL_INSTANCED
            #pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"
            float3 _LightDirection, _LightPosition;

            float4 VertShadow(FL_TerrainAttributes IN) : SV_POSITION
            {
                float3 posWS, nrmWS, tint;
                FL_TerrainWorld(IN, posWS, nrmWS, tint);
                #if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
                    float3 L = normalize(_LightPosition - posWS);
                #else
                    float3 L = _LightDirection;
                #endif
                float4 p = TransformWorldToHClip(ApplyShadowBias(posWS, nrmWS, L));
                #if UNITY_REVERSED_Z
                    p.z = min(p.z, UNITY_NEAR_CLIP_VALUE);
                #else
                    p.z = max(p.z, UNITY_NEAR_CLIP_VALUE);
                #endif
                return p;
            }
            half4 FragNull() : SV_Target { return 0; }
            ENDHLSL
        }

        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            ZWrite On ColorMask R
            Cull [_Cull]

            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex VertDepth
            #pragma fragment FragNull
            #pragma multi_compile_local _ _FL_INSTANCED

            float4 VertDepth(FL_TerrainAttributes IN) : SV_POSITION
            {
                float3 posWS, nrmWS, tint;
                FL_TerrainWorld(IN, posWS, nrmWS, tint);
                posWS.y -= FL_CurvatureDrop(posWS, _WorldSpaceCameraPos);
                return TransformWorldToHClip(posWS);
            }
            half4 FragNull() : SV_Target { return 0; }
            ENDHLSL
        }
    }
    Fallback Off
}
