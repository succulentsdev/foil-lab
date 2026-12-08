// TerrainGround.shader — terrain.js's ground material (terrainMat) as far as Phase 3b-3b-1 goes: the
// MeshStandardMaterial it starts from (vertex colours = the DEM ground / lake-bed colours terrain.js computed,
// roughness 0.96, metalness 0, envMapIntensity 0.5), lit by URP's PBR, then three's order at the end of the
// standard fragment: tone mapping (FoilLabGlslCompat toneMapping(), as the web tone-maps per material), then fog.
// terrain.js's onBeforeCompile patches (aerial ortho albedo, procedural ground layers, detail normals, haze) are
// Phase 3b-3b-2. Meshes come from TerrainGround (baked by unity/tools/bake_terrain.mjs), already in Unity's frame.
Shader "FoilLab/TerrainGround"
{
    Properties
    {
        _Roughness ("Roughness (three)", Range(0, 1)) = 0.96
        _EnvMapIntensity ("Env map intensity (three)", Range(0, 1)) = 0.5
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }
            Cull Back

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #pragma multi_compile_fog

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            CBUFFER_START(UnityPerMaterial)
                float _Roughness, _EnvMapIntensity;
            CBUFFER_END

            struct Attributes { float3 positionOS : POSITION; float3 normalOS : NORMAL; float4 color : COLOR; float2 uv : TEXCOORD0; };
            struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float3 color : TEXCOORD2; float fog : TEXCOORD3; };

            Varyings Vert(Attributes IN)
            {
                Varyings o;
                o.positionWS = TransformObjectToWorld(IN.positionOS);
                o.positionCS = TransformWorldToHClip(o.positionWS);
                o.normalWS = TransformObjectToWorldNormal(IN.normalOS);
                o.color = IN.color.rgb;   // three keeps vertex colours linear
                o.fog = ComputeFogFactor(o.positionCS.z);
                return o;
            }

            float4 Frag(Varyings i) : SV_Target
            {
                InputData d = (InputData)0;
                d.positionWS = i.positionWS;
                d.positionCS = i.positionCS;
                d.normalWS = normalize(i.normalWS);
                d.viewDirectionWS = GetWorldSpaceNormalizeViewDir(i.positionWS);
                d.shadowCoord = TransformWorldToShadowCoord(i.positionWS);
                d.bakedGI = SampleSH(d.normalWS);
                d.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                d.shadowMask = half4(1, 1, 1, 1);

                SurfaceData s = (SurfaceData)0;
                s.albedo = i.color;
                s.metallic = 0;
                s.smoothness = 1 - _Roughness;      // three roughness is perceptual, as URP's smoothness
                s.occlusion = _EnvMapIntensity;     // URP's occlusion scales only the image-based light, as envMapIntensity
                s.alpha = 1;

                float3 c = UniversalFragmentPBR(d, s).rgb;
                c = toneMapping(c);                 // three: <tonemapping_fragment> before <fog_fragment>
                c = MixFog(c, i.fog);
                return float4(c, 1);
            }
            ENDHLSL
        }

        UsePass "Universal Render Pipeline/Lit/ShadowCaster"
        UsePass "Universal Render Pipeline/Lit/DepthOnly"
    }
    Fallback Off
}
