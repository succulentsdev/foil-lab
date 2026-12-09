// TerrainGround.shader — terrain.js's ground material (terrainMat: MeshStandardMaterial + patchMaterial(…, 'ground'),
// TERRAIN_DETAIL + TERRAIN_GROUND, GROUND_LITE on 'low') for the baked DEM grids and lake beds.
// The patch snippets are converted from the web build (Generated/TerrainGroundFS*.hlsl, unity/tools/build_terrain_shaders.sh):
// forest canopy colour and relief (FS_DETAIL / FS_CANOPY_NORMAL), the ortho albedo (FS_ORTHO), the ground layers near the
// camera (FS_GROUND: sand, pebbles, berm grass, wet stone, cliffs, the procedural lake bed and weed beds) with their
// roughness and micro-relief normal, then after lighting three's order: light scale, tone mapping, night haze (FS_HAZE),
// day fog (FS_FOG). The vertex stage is VS_PROJECT by hand: the varyings are in the web frame (the noise lattices are
// world-anchored there), the curvature drop moves the drawn surface, lighting uses the true one.
// Lighting is URP's PBR, not three's MeshStandardMaterial; FS_GROUND_SPEC (the wet band's sky reflection × (1 + terWet))
// rides on URP's occlusion, which scales the indirect diffuse too.
// Firewatch (uFwOn, FirewatchView): firewatchAtmosphere.js flattenTerrain(mat, 'ground'): roughness 1, envMapIntensity 0
// (so the fill is env.js's hemisphere light alone, as BoatLit adds it), then after terrain.js's own haze / fog the
// palette ground (Generated/FwFlatGround.hlsl: sand / grass / cliff / beach by albedo and slope, lit by the screen-space
// facet normal) mixed in by uP_groundFlat, and fog.js fwFog. As on the web it runs by night too.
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
            #pragma target 4.5
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #pragma multi_compile_local _ _FL_GROUND_LITE

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"

            CBUFFER_START(UnityPerMaterial)
                float _Roughness, _EnvMapIntensity;
            CBUFFER_END
            float _FlSnowLine, _FlCliffTint;       // Unity-side per-lake additions (LakeShoreProps): snow above this height (world m above the lake), pale limestone on steep slopes
            float uFwOn;                         // FirewatchView: the Firewatch layer is on
            float3 _FlHemiSky, _FlHemiGround;    // env.js HemisphereLight (linear x intensity), as BoatLit

            // terrain.js's varyings (VS_DECL), web frame
            static float3 vTerWorld;
            static float2 vTerLocal;
            static float vTerFogDepth, vTerDetail, vTerH, vTerSlope;

            #if !defined(SHADER_STAGE_VERTEX)
                #if defined(_FL_GROUND_LITE)
                    #include "Generated/TerrainGroundFSLite.hlsl"
                #else
                    #include "Generated/TerrainGroundFS.hlsl"
                #endif
                #include "Generated/FwFlatGround.hlsl"   // flattenTerrain 'ground': fw_flat(fwAlb)
            #endif

            // terrain.js GLSL_CURVATURE: EARTH_RADIUS_WORLD = 6371000 × WORLD_SCALE (0.7)
            float FL_CurvatureDrop(float3 worldPos, float3 camPos) { float2 d = worldPos.xz - camPos.xz; return dot(d, d) * (0.87 / (2.0 * 4459700.0)); }

            struct Attributes { float3 positionOS : POSITION; float3 normalOS : NORMAL; float4 color : COLOR; float2 uv : TEXCOORD0; };
            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;   // Unity world, before the curvature drop (lighting, shadows)
                float3 normalWS : TEXCOORD1;
                float3 color : TEXCOORD2;
                float3 terWorld : TEXCOORD3;     // vTerWorld (web, dropped)
                float4 terA : TEXCOORD4;         // vTerLocal.xy, vTerFogDepth, vTerDetail
                float2 terB : TEXCOORD5;         // vTerH, vTerSlope
            };

            Varyings Vert(Attributes IN)
            {
                Varyings o;
                float3 posWS = TransformObjectToWorld(IN.positionOS);
                float3 nWS = TransformObjectToWorldNormal(IN.normalOS);
                float3 w = FL_ToWeb(posWS);                       // terrain group frame = web world (shift 0)
                float drop = FL_CurvatureDrop(w, cameraPosition);
                o.terB = float2(w.y, 1.0 - saturate(normalize(nWS).y));
                float2 local = w.xz;
                w.y -= drop;
                o.terWorld = w;
                float3 drawn = posWS; drawn.y -= drop;
                float3 vpos = TransformWorldToView(drawn);
                o.terA = float4(local, -vpos.z, IN.uv.x);         // aDetail rides in uv.x (TerrainGroundView)
                o.positionCS = TransformWViewToHClip(vpos);
                o.positionWS = posWS;
                o.normalWS = nWS;
                o.color = IN.color.rgb;                            // three keeps vertex colours linear
                return o;
            }

            #if !defined(SHADER_STAGE_VERTEX)   // the converted snippets (and so Frag) exist in the fragment stage only
            float4 Frag(Varyings i) : SV_Target
            {
                vTerWorld = i.terWorld; vTerLocal = i.terA.xy; vTerFogDepth = i.terA.z; vTerDetail = i.terA.w;
                vTerH = i.terB.x; vTerSlope = i.terB.y;

                // three: diffuseColor = vec4(diffuse, opacity); <color_fragment> multiplies the vertex colour in
                float4 diffuseColor = float4(diffuse * i.color, 1.0);
                bool fw = uFwOn > 0.5;
                float roughnessFactor = fw ? 1.0 : _Roughness;         // flattenTerrain: mat.roughness = 1
                float3x3 V3 = (float3x3)viewMatrix;
                float3 nWS = normalize(i.normalWS);
                float3 normal = normalize(mul(V3, FL_ToWeb(nWS)));   // three's view-space normal
                float terWet;
                ter_surface(diffuseColor, roughnessFactor, normal, terWet);
                if (_FlSnowLine > 0.0)   // snow: thin patchy line, steep faces shed it
                {
                    float sn = smoothstep(_FlSnowLine, _FlSnowLine + 90.0, vTerH + 25.0 * sin(vTerLocal.x * 0.013) * sin(vTerLocal.y * 0.017)) * (1.0 - smoothstep(0.30, 0.55, vTerSlope));
                    diffuseColor.rgb = lerp(diffuseColor.rgb, float3(0.62, 0.66, 0.72), sn);
                }
                if (_FlCliffTint > 0.0)   // limestone: steep, high faces go pale grey-cream
                {
                    float cl = smoothstep(0.28, 0.5, vTerSlope) * smoothstep(8.0, 30.0, vTerH) * _FlCliffTint;
                    diffuseColor.rgb = lerp(diffuseColor.rgb, float3(0.36, 0.33, 0.27), cl);
                }
                nWS = FL_ToWeb(mul(transpose(V3), normal));           // back to Unity world (V3 is orthonormal)
                float3 fwAlb = diffuseColor.rgb;                      // flattenTerrain: before <lights_fragment_begin>

                InputData d = (InputData)0;
                d.positionWS = i.positionWS;
                d.positionCS = i.positionCS;
                d.normalWS = normalize(nWS);
                d.viewDirectionWS = GetWorldSpaceNormalizeViewDir(i.positionWS);
                d.shadowCoord = TransformWorldToShadowCoord(i.positionWS);
                d.bakedGI = SampleSH(d.normalWS);
                d.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                d.shadowMask = half4(1, 1, 1, 1);

                SurfaceData s = (SurfaceData)0;
                s.albedo = diffuseColor.rgb;
                s.metallic = 0;
                s.smoothness = 1 - roughnessFactor;                   // three roughness is perceptual, as URP's smoothness
                s.occlusion = (fw ? 0.0 : _EnvMapIntensity) * (1.0 + terWet);   // envMapIntensity (0 under flattenTerrain), and FS_GROUND_SPEC's wet-band boost
                s.alpha = 1;

                float3 c = UniversalFragmentPBR(d, s).rgb;
                if (fw) c += lerp(_FlHemiGround, _FlHemiSky, 0.5 * d.normalWS.y + 0.5) * s.albedo * INV_PI;   // hemi fill (RE_IndirectDiffuse)
                c *= uLightScale;                                      // FS_LIGHTSCALE (no emissive)
                _glFragColor = float4(toneMapping(c), 1.0);            // <tonemapping_fragment>
                ter_post();                                            // FS_HAZE, then FS_FOG
                if (fw) fw_flat(fwAlb);                                // flattenTerrain at <premultiplied_alpha_fragment>
                return _glFragColor;
            }
            #endif
            ENDHLSL
        }

        UsePass "Universal Render Pipeline/Lit/ShadowCaster"
        UsePass "Universal Render Pipeline/Lit/DepthOnly"
    }
    Fallback Off
}
