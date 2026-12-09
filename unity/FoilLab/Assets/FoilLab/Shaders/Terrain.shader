// Terrain.shader — terrain.js's tree material and underwaterLife.js's rock / kelp / bush materials (MeshStandardMaterial
// + their onBeforeCompile patches) on URP's PBR lighting, for the meshes TerrainView loads from the createTerrain() bake.
// Common: vertex × material × instance colour (linear, as three), roughness / metalness, the earth-curvature drop
// (GLSL_CURVATURE, after the model matrix as VS_PROJECT), sun shadows, three's per-material tone mapping.
//   _FL_TREE   patchMaterial(treeMat, 'tree') + patchConiferLight: TREE_FS_AO (base→tip gradient, ground AO from the unit
//              tree's local height), RE_Direct_Tree (wrapped diffuse × uTreeWrap), TREE_FS_RIM (back-lit rim), light scale,
//              then FS_HAZE / FS_FOG converted from terrain.js (Generated/TerrainTreeFS.hlsl)
//   _FL_KELP   swayMaterial: root-pinned current sway growing as aH^pw, root colour aKBase → tip instance colour
//   _FL_MOSS   the boulders: slope-driven two-tone moss (world normal up, world-space patch noise) and the world-space
//              Worley caustics gated by the direct sun (WATER_OPT 2 'sunGate')
// Firewatch (uFwOn, FirewatchView), as firewatchAtmosphere.js patches the terrain group: the tree material gets
// flattenTerrain(mat, 'tree') (roughness 1, envMapIntensity 0 with the hemisphere fill, then the palette height ramp, wrap
// light and sun rim mixed in by uP_treeFlat and fwFog: Generated/FwFlatTree.hlsl); every other material unifyMaterial
// (roughness 1, metalness 0, the indirect diffuse re-hued toward uP_shadowTint, fwFog in place of three's fog chunk:
// Generated/FwUnify.hlsl). Both run by night too, as on the web.
// Not here: env.js's underwater absorption wrapper on the underwater materials (the water's refraction pass, 3b-4).
// Landmarks and buoys (landmarks.js, buoys.js; TerrainView on the landmarks bake, BuoysView): the same MeshStandard port
// with the maps a bake may carry: map (sRGB), emissiveMap x emissive x intensity (by mode), roughness / metalness from
// the rm map (G / B), each with its own uv matrix; the shore drape's contact AO (indirect x ao, direct sun x mix(1, ao,
// uLmAODirect)); buoys.js's warm rim (_Rim: fresnel x albedo, indirect); scene fog (three's FogExp2 = URP's exp2 fog,
// after tone mapping, _SceneFog); no curvature drop (_Curve 0: three's plain materials have none). Under Firewatch every
// landmark material takes unifyMaterial, the pines too (_FwLandmark: fwFog and the matte settings, not flattenTerrain).
// Additional (point) lights: the landmarks' shoreline accents.
// Instanced meshes (_FL_INSTANCED): TerrainView draws them with Graphics.RenderMeshPrimitives; the instance's Unity-frame
// object-to-world matrix and colour come from _FlInstMatrix / _FlInstColor[SV_InstanceID] (the group transform folded
// in), and the kelp root colour from _FlInstBase.
Shader "FoilLab/Terrain"
{
    Properties
    {
        _BaseColor ("Colour (three material.color, linear)", Color) = (1, 1, 1, 1)
        _Roughness ("Roughness", Range(0, 1)) = 0.96
        _Metalness ("Metalness", Range(0, 1)) = 0
        _EnvIntensity ("Env map intensity", Range(0, 2)) = 0.5
        _LightScale ("Light scale (non-tree materials)", Float) = 1
        _VertexColors ("Use vertex colours", Float) = 1
        _Map ("Map (sRGB)", 2D) = "white" {}
        _EmissiveMap ("Emissive map (sRGB)", 2D) = "white" {}
        _RMMap ("Roughness (G) / metalness (B) map", 2D) = "white" {}
        _AOTex ("Contact AO (R)", 2D) = "white" {}
        _MapUv0 ("map uv matrix row 0", Vector) = (1, 0, 0, 0)
        _MapUv1 ("map uv matrix row 1", Vector) = (0, 1, 0, 0)
        _EmUv0 ("emissiveMap uv row 0", Vector) = (1, 0, 0, 0)
        _EmUv1 ("emissiveMap uv row 1", Vector) = (0, 1, 0, 0)
        _RmUv0 ("roughnessMap uv row 0", Vector) = (1, 0, 0, 0)
        _RmUv1 ("roughnessMap uv row 1", Vector) = (0, 1, 0, 0)
        _Emissive ("Emissive x intensity (linear)", Vector) = (0, 0, 0, 0)
        _AOBox ("Contact AO box (x0, z0, 1/w, 1/h), web frame", Vector) = (0, 0, 0, 0)
        _AODirect ("Contact AO on the direct sun", Float) = 0.55
        _Rim ("Rim (rgb x strength, power)", Vector) = (0, 0, 0, 1)
        _SceneFog ("Scene fog (three fog: true)", Float) = 0
        _Curve ("Earth-curvature drop", Float) = 1
        _FwLandmark ("Firewatch: unifyMaterial even on the tree variant", Float) = 0
        _NoFw ("Never Firewatch-patched (the buoys)", Float) = 0
        _Sway ("Kelp sway (ax, az, pw)", Vector) = (0, 0, 1, 0)
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull (three FrontSide = Back)", Float) = 2
        [Toggle(_FL_INSTANCED)] _Instanced ("Instanced", Float) = 0
        [Toggle(_FL_FLAT)] _Flat ("Flat shading", Float) = 0
    }

    HLSLINCLUDE
    #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

    CBUFFER_START(UnityPerMaterial)
        float4 _BaseColor, _Sway;
        float _Roughness, _Metalness, _EnvIntensity, _LightScale, _VertexColors, _Cull;
        float4 _MapUv0, _MapUv1, _EmUv0, _EmUv1, _RmUv0, _RmUv1, _Emissive, _AOBox, _Rim;
        float _AODirect, _SceneFog, _Curve, _FwLandmark, _NoFw;
    CBUFFER_END

    #if defined(_FL_INSTANCED)
        StructuredBuffer<float4x4> _FlInstMatrix;
        StructuredBuffer<float4> _FlInstColor;
        StructuredBuffer<float4> _FlInstBase;   // kelp / bush root colour (aKBase), else unused
    #endif

    // terrain.js GLSL_CURVATURE: EARTH_RADIUS_WORLD = 6371000 × WORLD_SCALE (0.7)
    float FL_CurvatureDrop(float3 worldPos, float3 camPos)
    {
        float2 d = worldPos.xz - camPos.xz;
        return dot(d, d) * (0.87 / (2.0 * 4459700.0)) * _Curve;
    }

    struct FL_TerrainAttributes
    {
        float3 positionOS : POSITION;
        float3 normalOS : NORMAL;
        float4 color : COLOR;
        float2 uv0 : TEXCOORD0;   // three's uv (landmark maps)
        float2 uv1 : TEXCOORD1;   // aH (kelp / bush height along the plant, 0 at the root)
        uint instanceID : SV_InstanceID;
    };

    float4x4 FL_ObjectToWorld(uint id)
    {
        #if defined(_FL_INSTANCED)
            return _FlInstMatrix[id];
        #else
            return UNITY_MATRIX_M;
        #endif
    }

    // object -> world (Unity frame) position and normal; kelp sway applied in object space first (web: transformed.x / z)
    void FL_TerrainWorld(FL_TerrainAttributes IN, out float3 posWS, out float3 nrmWS)
    {
        float4x4 M = FL_ObjectToWorld(IN.instanceID);
        float3 p = IN.positionOS;
        #if defined(_FL_KELP)
            float3 kbU = mul(M, float4(0, 0, 0, 1)).xyz;
            float3 kb = float3(kbU.x, kbU.y, -kbU.z);                          // the root, web world
            float sway = pow(max(IN.uv1.x, 0.0), _Sway.z), t = _Time.y;
            p.x += sin(t * 1.4 + kb.x * 0.4 + kb.z * 0.3) * _Sway.x * sway;
            p.z -= cos(t * 1.1 + kb.z * 0.5) * _Sway.y * sway;                // web +z = Unity -z (object frame mirrored)
        #endif
        posWS = mul(M, float4(p, 1)).xyz;
        float3x3 M3 = (float3x3)M;
        float3 s2 = float3(dot(M3._m00_m10_m20, M3._m00_m10_m20), dot(M3._m01_m11_m21, M3._m01_m11_m21), dot(M3._m02_m12_m22, M3._m02_m12_m22));
        nrmWS = normalize(mul(M3, IN.normalOS / max(s2, 1e-12)));   // inverse transpose of R·S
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
            #pragma multi_compile_local _ _FL_TREE _FL_KELP _FL_MOSS
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile _ _FORWARD_PLUS

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"   // toneMapping(), cameraPosition (web), FL_ToWeb

            // terrain.js varyings used by the converted haze / fog (web frame)
            static float3 vTerWorld;
            static float2 vTerLocal;
            static float vTerFogDepth, vTerDetail, vTerH, vTerSlope;
            #if defined(_FL_TREE) && !defined(SHADER_STAGE_VERTEX)
                #include "Generated/TerrainTreeFS.hlsl"
                // TREE_LIGHT (terrain.js; LOOK.firewatch / LOOK.forest), set by TerrainView
                float3 uTreeSun, uTreeRimCol, uTreeGrad, uTreeTip;
                float uTreeWrap;
                static float3 vTreeLoc;
                #include "Generated/FwFlatTree.hlsl"   // flattenTerrain 'tree': fw_flat(fwAlb)
            #elif !defined(SHADER_STAGE_VERTEX)
                #include "Generated/FwUnify.hlsl"      // fwFog + unifyMaterial's fw_shadowTint(ind)
            #endif
            float uFwOn;                               // FirewatchView: the Firewatch layer is on
            float3 _FlHemiSky, _FlHemiGround;          // env.js HemisphereLight (linear x intensity), as BoatLit
            #if defined(_FL_MOSS)
                float3 uMossA, uMossB, uCauT;
                float4 uCauS;
                float2 uMossRamp;
                float uMossCover;
                // underwaterLife.js RK_LACE
                float2 rkH(float2 p) { p = float2(dot(p, float2(127.1, 311.7)), dot(p, float2(269.5, 183.3))); return frac(sin(p) * 43758.5453); }
                float rkLace(float2 p, float t, float w)
                {
                    float2 i = floor(p), f = frac(p); float d1 = 8.0, d2 = 8.0;
                    [unroll] for (int y = -1; y <= 1; y++) [unroll] for (int x = -1; x <= 1; x++)
                    {
                        float2 g = float2(x, y); float2 o = 0.5 + 0.5 * sin(t + 6.2831 * rkH(i + g)); float2 r = g + o - f; float d = dot(r, r);
                        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
                    }
                    return 1.0 - smoothstep(0.0, w, sqrt(d2) - sqrt(d1));
                }
            #endif

            struct V2F
            {
                float4 positionCS : SV_POSITION;
                float3 posWS : TEXCOORD0;       // before the curvature drop (lighting and shadows use the true surface)
                float3 nrmWS : TEXCOORD1;
                float3 albedo : TEXCOORD2;      // material × vertex × instance colour (kelp: tip colour)
                float4 ter : TEXCOORD3;         // vTerWorld (web, dropped), vTerFogDepth
                float4 aux : TEXCOORD4;         // tree: unit-tree local position (vTreeLoc); kelp: root colour, aH
                float2 uv : TEXCOORD5;          // three's uv (landmark maps)
            };
            TEXTURE2D(_Map); SAMPLER(sampler_Map);
            TEXTURE2D(_EmissiveMap); SAMPLER(sampler_EmissiveMap);
            TEXTURE2D(_RMMap); SAMPLER(sampler_RMMap);
            TEXTURE2D(_AOTex); SAMPLER(sampler_AOTex);
            float2 FL_Uv(float2 uv, float4 r0, float4 r1) { float3 u = float3(uv, 1); return float2(dot(r0.xyz, u), dot(r1.xyz, u)); }   // three uvTransform

            V2F Vert(FL_TerrainAttributes IN)
            {
                V2F o;
                float3 posWS, nrmWS;
                FL_TerrainWorld(IN, posWS, nrmWS);
                float3 tint = 1;
                #if defined(_FL_INSTANCED)
                    tint = _FlInstColor[IN.instanceID].rgb;
                #endif
                float3 vc = _VertexColors > 0.5 ? IN.color.rgb : 1;
                o.albedo = _BaseColor.rgb * vc * tint;
                o.aux = float4(IN.positionOS.x, IN.positionOS.y, -IN.positionOS.z, 0);   // three's position (web object frame)
                #if defined(_FL_KELP)
                    float3 kbase = 1;
                    #if defined(_FL_INSTANCED)
                        kbase = _FlInstBase[IN.instanceID].rgb;
                    #endif
                    o.aux = float4(kbase, IN.uv1.x);
                #endif
                o.posWS = posWS; o.nrmWS = nrmWS;
                o.uv = IN.uv0;
                float drop = FL_CurvatureDrop(posWS, _WorldSpaceCameraPos);
                float3 drawn = posWS; drawn.y -= drop;
                float3 vpos = TransformWorldToView(drawn);
                o.ter = float4(FL_ToWeb(drawn), -vpos.z);
                o.positionCS = TransformWViewToHClip(vpos);
                return o;
            }

            #if !defined(SHADER_STAGE_VERTEX)
            float4 Frag(V2F i, bool front : SV_IsFrontFace) : SV_Target
            {
                vTerWorld = i.ter.xyz; vTerFogDepth = i.ter.w;
                bool fw = uFwOn > 0.5 && _NoFw < 0.5;
                float4 rm = SAMPLE_TEXTURE2D(_RMMap, sampler_RMMap, FL_Uv(i.uv, _RmUv0, _RmUv1));   // roughnessmap / metalnessmap
                float metal = fw ? 0.0 : _Metalness * rm.b;   // flattenTerrain / unifyMaterial: metalness 0, roughness 1
                float rough = _Roughness * rm.g;
                float3 n = normalize(i.nrmWS);
                #if defined(_FL_FLAT)
                    n = normalize(cross(ddy(i.posWS), ddx(i.posWS)));
                #else
                    n = front ? n : -n;   // three's DoubleSide flips back-face normals
                #endif
                float3 albedo = i.albedo * SAMPLE_TEXTURE2D(_Map, sampler_Map, FL_Uv(i.uv, _MapUv0, _MapUv1)).rgb;   // map_fragment
                float3 webPos = FL_ToWeb(i.posWS);
                // landmarks.js FS_CONTACT_AO (the shore drape: group-frame x / z, web)
                float lmAO = 1.0;
                {
                    float2 lmUv = (webPos.xz - _AOBox.xy) * _AOBox.zw;
                    if (lmUv.x > 0.0 && lmUv.y > 0.0 && lmUv.x < 1.0 && lmUv.y < 1.0) lmAO = SAMPLE_TEXTURE2D(_AOTex, sampler_AOTex, lmUv).r;
                }

                #if defined(_FL_TREE)
                {   // TREE_FS_AO (vTreeLoc = the unit tree's position)
                    float3 tl = i.aux.xyz;
                    vTreeLoc = tl;
                    float tH = clamp(tl.y, 0.0, 1.0);
                    float tR = length(tl.xz);
                    float rMax = max(0.2 * (1.0 - 0.85 * tH), 0.03);
                    float ao = lerp(1.0 - uTreeGrad.z, 1.0, smoothstep(0.0, uTreeGrad.y, tH)) * lerp(0.8, 1.0, smoothstep(0.15, 0.85, tR / rMax));
                    float3 grad = lerp((float3)uTreeGrad.x, (float3)1.0, smoothstep(0.0, 0.55, tH)) * lerp((float3)1.0, uTreeTip, smoothstep(0.55, 1.0, tH));
                    albedo *= ao * grad;
                }
                #elif defined(_FL_KELP)
                {   // color_fragment replaced: root colour → tip (instance) colour along aH
                    float kh = i.aux.w;
                    albedo = _BaseColor.rgb * lerp(i.aux.rgb * (0.75 + 0.25 * smoothstep(0.0, 0.2, kh)), i.albedo / max(_BaseColor.rgb, 1e-5), smoothstep(0.05, 0.95, kh));
                }
                #elif defined(_FL_MOSS)
                {   // world-up faces take the moss (web world position for the patch noise)
                    float mUp = n.y;
                    float3 mWp = webPos;
                    float mN = 0.5 + 0.5 * sin(mWp.x * 3.1 + 1.7 * sin(mWp.z * 2.3)) * sin(mWp.z * 3.7 + 1.3 * sin(mWp.x * 1.9));
                    float mM = smoothstep(uMossRamp.x, uMossRamp.y, mUp) * smoothstep(1.0 - uMossCover - 0.25, 1.0 - uMossCover + 0.2, mN + 0.4 * mUp);
                    albedo = lerp(albedo, lerp(uMossB, uMossA, mN), 0.92 * mM);
                }
                #endif

                InputData d = (InputData)0;
                d.positionWS = i.posWS;
                d.normalWS = n;
                d.viewDirectionWS = SafeNormalize(GetWorldSpaceViewDir(i.posWS));
                d.shadowCoord = TransformWorldToShadowCoord(i.posWS);
                d.bakedGI = SampleSH(n);
                #if !defined(_FL_TREE)
                    float3 fwSH = d.bakedGI;
                    if (fw) d.bakedGI = 0;   // unifyMaterial: the indirect diffuse is added below, re-hued
                #endif
                d.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                d.shadowMask = 1;
                SurfaceData s = (SurfaceData)0;
                s.albedo = albedo;
                s.metallic = metal;
                s.smoothness = fw ? 0.0 : 1 - rough;
                s.occlusion = _EnvIntensity * lmAO;   // URP's occlusion scales only the image-based light, as envMapIntensity
                #if defined(_FL_TREE)
                    if (fw && _FwLandmark < 0.5) s.occlusion = 0;   // flattenTerrain: envMapIntensity 0
                #endif
                s.alpha = 1;
                float3 c = UniversalFragmentPBR(d, s).rgb;
                #if defined(_FL_TREE)
                    if (fw && _FwLandmark < 0.5) c += lerp(_FlHemiGround, _FlHemiSky, 0.5 * n.y + 0.5) * albedo * INV_PI;   // hemi fill (RE_IndirectDiffuse)
                #else
                    if (fw) c += fw_shadowTint(fwSH * s.occlusion * albedo * OneMinusReflectivityMetallic(0.0));   // <lights_fragment_end>
                #endif

                // the direct sun's diffuse irradiance × albedo, three's units (URP's light intensity carries three's 1/π)
                Light L = GetMainLight(d.shadowCoord);
                float ndl = dot(n, L.direction);
                float3 sunDiffuse = L.color * L.shadowAttenuation * L.distanceAttenuation * albedo * (1.0 - metal);
                c -= sunDiffuse * saturate(ndl) * (1.0 - lerp(1.0, lmAO, _AODirect));   // contact AO on the direct sun (diffuse)
                {   // buoys.js rim: indirectDiffuse += uBRim.rgb * diffuseColor * fresnel
                    float3 bv = normalize(_WorldSpaceCameraPos - i.posWS);
                    c += _Rim.rgb * albedo * pow(1.0 - saturate(abs(dot(n, bv))), _Rim.w);
                }
                c += _Emissive.rgb * SAMPLE_TEXTURE2D(_EmissiveMap, sampler_EmissiveMap, FL_Uv(i.uv, _EmUv0, _EmUv1)).rgb;   // emissivemap_fragment
                #if defined(_FL_TREE)
                    float wrap = max(saturate((ndl + 0.55) / 1.55) - saturate(ndl), 0.0);
                    c += sunDiffuse * wrap * uTreeWrap;                                  // RE_Direct_Tree
                    float3 sunW = normalize(float3(uTreeSun.x, uTreeSun.y, -uTreeSun.z)); // web -> Unity
                    float3 vd = normalize(_WorldSpaceCameraPos - i.posWS);                // vViewPosition = -mvPosition: surface -> camera
                    float edge = pow(1.0 - saturate(abs(dot(n, -vd))), 3.0);
                    float back = smoothstep(-0.1, 0.75, dot(vd, sunW));
                    c += uTreeRimCol * albedo * (1.0 - metal) * edge * back * 2.2;   // TREE_FS_RIM (indirect diffuse)
                    c *= uLightScale;                                                    // FS_LIGHTSCALE
                #elif defined(_FL_MOSS)
                {   // world-space Worley caustics on the boulders, gated by the sun's direct diffuse (WATER_OPT 2)
                    float3 cWp = webPos;
                    float cD = max(-cWp.y, 0.0), cT = _Time.y * uCauT.z;
                    float2 cp = cWp.xz * uCauT.x;
                    float c1 = rkLace(cp + float2(0.31, -0.17) * cT, cT, uCauT.y);
                    float2 cp2 = float2(0.8 * cp.x + 0.6 * cp.y, -0.6 * cp.x + 0.8 * cp.y);   // GLSL mat2(0.8, -0.6, 0.6, 0.8) * cp
                    float c2 = rkLace(cp2 * 1.37 - float2(0.31, -0.17) * cT * 1.1 + 5.3, cT * 1.21, uCauT.y);
                    float cA = pow(clamp(0.65 * c1 * c2 + 0.18 * (c1 + c2), 0.0, 1.5), 1.35);
                    float cF = (1.0 + 0.6 * (1.0 - smoothstep(0.0, uCauS.y, cD))) * exp(-cD * uCauS.z) * (1.0 - smoothstep(0.4 * uCauS.w, uCauS.w, cD));
                    float3 cauLight = albedo * float3(1.0, 0.97, 0.85) * cA * cF * uCauS.x * 0.9;
                    float sunGate = saturate(dot(sunDiffuse * saturate(ndl), float3(0.3, 0.6, 0.1)) * 1.4);
                    c += cauLight * sunGate;
                    c *= _LightScale;
                }
                #else
                    c *= _LightScale;
                #endif

                _glFragColor = float4(toneMapping(c), 1.0);   // <tonemapping_fragment>
                #if defined(_FL_TREE)
                    ter_post();                               // FS_HAZE, then FS_FOG
                    if (fw && _FwLandmark < 0.5) fw_flat(albedo);   // flattenTerrain at <premultiplied_alpha_fragment> (fwAlb: after TREE_FS_AO)
                    else if (fw) _glFragColor.rgb = fwFog(_glFragColor.rgb, vTerWorld);   // landmark pines: unifyMaterial's fog
                #else
                    if (fw) _glFragColor.rgb = fwFog(_glFragColor.rgb, vTerWorld);   // fog.js's chunk: three's fog_fragment
                #endif
                if (!fw && _SceneFog > 0.5)
                {   // three FogExp2 (fog_fragment): URP's exp2 law on the view depth, unity_FogParams.x = density / sqrt(ln 2)
                    float fz = unity_FogParams.x * i.ter.w;
                    _glFragColor.rgb = lerp(unity_FogColor.rgb, _glFragColor.rgb, saturate(exp2(-fz * fz)));
                }
                return _glFragColor;
            }
            #endif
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
            #pragma multi_compile_local _ _FL_KELP
            #pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"
            float3 _LightDirection, _LightPosition;

            float4 VertShadow(FL_TerrainAttributes IN) : SV_POSITION
            {
                float3 posWS, nrmWS;
                FL_TerrainWorld(IN, posWS, nrmWS);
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
            #pragma multi_compile_local _ _FL_KELP

            float4 VertDepth(FL_TerrainAttributes IN) : SV_POSITION
            {
                float3 posWS, nrmWS;
                FL_TerrainWorld(IN, posWS, nrmWS);
                posWS.y -= FL_CurvatureDrop(posWS, _WorldSpaceCameraPos);
                return TransformWorldToHClip(posWS);
            }
            half4 FragNull() : SV_Target { return 0; }
            ENDHLSL
        }
    }
    Fallback Off
}
