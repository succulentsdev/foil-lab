// BoatSail.shader — boat.js's patched sail cloth (makeSailMaterial / patchSailShader) in URP, for the Hobie's mainsail bands and jib:
// cross-cut panel seams and luff / leech / foot tapes (double cloth: darker, opaque), the woven 2.8 cm micro-grid as a bump on the shading
// normal, back-lit transmission through the dyed cloth (tint = colour^1.35, warm), the sunset rim, the "RTX" glow and the look-07 per-stripe
// back-light, the night floor, and the vertex motion (camber breathing with the pressure, a leech flutter). Per-vertex cloth coordinates
// (v along the luff, f along the chord, chord at rest) come in UV1 (HobieSails.MainCoord / JibCoord). Lit like BoatLit (URP PBR for the sun,
// SH environment, HemisphereLight fill, boat.js's bounce / rim / nav-light patch, three's tone mapping). Globals from BoatLookDriver.
// Differences: no shadow normal-offset turned toward the light (URP's own bias stays), and the transmission / back-light gate uses URP's main light.
Shader "FoilLab/BoatSail"
{
    Properties
    {
        _BaseColor ("Cloth colour (linear)", Color) = (1, 1, 1, 1)
        _Roughness ("Roughness", Range(0, 1)) = 0.8
        _EnvIntensity ("Env map intensity", Range(0, 2)) = 1
        _SailBand ("Band from, to (luff fraction), panels, chord scale", Vector) = (0, 1, 1, 1)
        _SailGeo ("Luff height m, seam slope, seam half width m", Vector) = (1, 0.03, 0.009, 0)
        _SailTape ("Luff sleeve, leech tape, foot tape (m)", Vector) = (0.045, 0.025, 0.025, 0)
        _SailMotion ("Pressure, leech flutter, phase", Vector) = (0.5, 0.3, 0, 0)
        _SailTrans ("Transmission (RIG.cloth.trans, scaled by daylight)", Float) = 0.30
        _SailLobe ("Forward scatter (RIG.cloth.transLobe)", Float) = 1.6
        _SailBack ("Back-light strength, power", Vector) = (1.35, 2.5, 0, 0)
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull", Float) = 0
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }
        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }
            Cull [_Cull]

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Include/FoilLabGlslCompat.hlsl"
            #include "Include/FoilLabBoatPatch.hlsl"

            CBUFFER_START(UnityPerMaterial)
                float4 _BaseColor, _SailBand, _SailGeo, _SailTape, _SailMotion, _SailBack;
                float _Roughness, _EnvIntensity, _SailTrans, _SailLobe, _Cull;
            CBUFFER_END
            float3 _FlHemiSky, _FlHemiGround, _FlSailSun;
            float _FlSailDay, _FlSailTime;

            struct Attributes { float3 positionOS : POSITION; float3 normalOS : NORMAL; float3 sail : TEXCOORD1; };
            struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float3 sail : TEXCOORD2; };

            Varyings Vert(Attributes IN)
            {
                // pass 2: camber breathing and a leech ripple, along the cloth normal, a few cm at most; luff pinned to the mast
                float sv = IN.sail.x, sf = saturate(IN.sail.y), ch = IN.sail.z;
                float P = _SailMotion.x, tt = _FlSailTime + _SailMotion.z;
                float belly = sin(3.14159265 * sf) * (0.35 + 0.65 * sv * (1.0 - 0.4 * sv));
                float br = P * (0.55 * sin(tt * 1.7 + sv * 1.3) + 0.3 * sin(tt * 2.9 + 0.7) + 0.15 * sin(tt * 5.3 + sf * 2.0));
                float lm = smoothstep(0.8, 1.0, sf) * (0.4 + 0.6 * sv);
                float fl = _SailMotion.y * lm * (0.65 * sin(tt * 19.0 - sv * 26.0) + 0.35 * sin(tt * 31.0 - sv * 47.0 + 1.3));
                float3 sn = IN.normalOS / max(length(IN.normalOS), 1e-6);
                float3 pos = IN.positionOS + sn * (ch * 0.011 * belly * br + 0.016 * fl) * smoothstep(0.0, 0.15, sf);
                Varyings o;
                o.positionWS = TransformObjectToWorld(pos);
                o.positionCS = TransformWorldToHClip(o.positionWS);
                o.normalWS = TransformObjectToWorldNormal(IN.normalOS);
                o.sail = IN.sail;
                return o;
            }

            float4 Frag(Varyings i, bool front : SV_IsFrontFace) : SV_Target
            {
                float3 n = normalize(i.normalWS); n = front ? n : -n;
                float3 albedo = _BaseColor.rgb;
                float rough = _Roughness;
                // ---- panel seams, luff sleeve, leech and foot tapes (SAIL_FS_MAIN)
                float sv = i.sail.x, sf = i.sail.y, sc = i.sail.z * _SailBand.w;
                float bandLen = max(_SailBand.y - _SailBand.x, 1e-3);
                float panelM = max(_SailGeo.x * bandLen / max(_SailBand.z, 1.0), 0.05);
                float s = (sv + (1.0 - sf) * _SailGeo.y - _SailBand.x) / bandLen * _SailBand.z;
                float ds = max(fwidth(s), 1e-4);
                float hw = _SailGeo.z / panelM;
                float d = abs(frac(s + 0.5) - 0.5);
                float seam = saturate((hw - d) / ds + 0.5) * saturate(2.0 * hw / ds);
                float dL = sf * sc, dE = (1.0 - sf) * sc, dF = sv * _SailGeo.x;
                float aL = max(fwidth(dL), 1e-4), aE = max(fwidth(dE), 1e-4), aF = max(fwidth(dF), 1e-4);
                float tape = max(max(1.0 - smoothstep(_SailTape.x - aL, _SailTape.x + aL, dL), 1.0 - smoothstep(_SailTape.y - aE, _SailTape.y + aE, dE)),
                                 1.0 - smoothstep(_SailTape.z - aF, _SailTape.z + aF, dF));
                float seamT = (1.0 - 0.55 * seam) * (1.0 - 0.6 * tape);
                albedo *= 1.0 - 0.04 * seam - 0.05 * tape;
                // ---- woven cloth: warp along the chord, weft up the luff (2.8 cm) as a pillow bump on the shading normal, faded below a pixel
                {
                    float wu = dL / 0.028, wv = dF / 0.028;
                    float fw = 1.0 - smoothstep(0.18, 0.45, max(max(fwidth(wu), fwidth(wv)), 1e-5));
                    float pil = sin(6.2831853 * wu) * sin(6.2831853 * wv);
                    float hgt = fw * 0.0006 * pil + 0.0010 * seam + 0.0007 * tape;
                    float3 dpx = ddx(i.positionWS), dpy = ddy(i.positionWS);
                    float3 r1 = cross(dpy, n), r2 = cross(n, dpx);
                    float det = dot(dpx, r1);
                    float3 grad = sign(det) * (ddx(hgt) * r1 + ddy(hgt) * r2);
                    n = normalize(abs(det) * n - grad);
                    rough = clamp(rough + fw * 0.07 * pil + 0.05 * seam, 0.04, 1.0);
                }
                float3 v = GetWorldSpaceNormalizeViewDir(i.positionWS);
                InputData dd = (InputData)0;
                dd.positionWS = i.positionWS; dd.positionCS = i.positionCS; dd.normalWS = n; dd.viewDirectionWS = v;
                dd.shadowCoord = TransformWorldToShadowCoord(i.positionWS);
                dd.bakedGI = SampleSH(n);
                dd.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.positionCS);
                dd.shadowMask = 1;
                SurfaceData sd = (SurfaceData)0;
                sd.albedo = albedo; sd.metallic = 0; sd.smoothness = 1 - rough; sd.occlusion = _EnvIntensity; sd.alpha = 1;
                sd.emission = _BaseColor.rgb * 0.05 * _FlSailDay;   // emissive = colour × 0.05 × daylight (glowMats)
                float3 c = UniversalFragmentPBR(dd, sd).rgb;
                c += lerp(_FlHemiGround, _FlHemiSky, 0.5 * n.y + 0.5) * albedo * INV_PI;
                // ---- transmission, rim, glow and per-stripe back-light (SAIL_FS_RE), for the sun's light
                {
                    Light L = GetMainLight(dd.shadowCoord);
                    float3 Ld = L.direction;                                   // toward the light
                    float3 lc = L.color * L.shadowAttenuation;                 // three's colour / π, shadowed
                    float gate = smoothstep(0.80, 0.96, dot(Ld, _FlSailSun));
                    float back = saturate(-dot(n, Ld));
                    float vl = dot(-v, Ld);
                    float lobe = pow(saturate(vl), 8.0);
                    float3 tint = pow(max(albedo, 0.0), 1.35) * float3(1.0, 0.88, 0.72);
                    float trans = _SailTrans * (0.25 + 0.75 * _FlSailDay);
                    c += lc * tint * (trans * gate * seamT * back * (0.35 + _SailLobe * lobe));
                    float rim = pow(1.0 - abs(dot(n, v)), 3.0) * smoothstep(0.1, 0.7, vl);
                    c += lc * (tint * 0.5 + float3(0.16, 0.10, 0.05)) * (trans * gate * rim * 1.4);
                    float glow = pow(saturate(vl), 3.0);
                    c += lc * (tint * float3(1.0, 0.84, 0.6)) * (trans * gate * seamT * seamT * (0.3 + 0.7 * back) * glow * 1.1);
                    float bk = pow(saturate(vl), _SailBack.y) * back;
                    c += lc * albedo * (_SailBack.x * _FlSailDay * gate * seamT * seamT * bk);
                }
                c += albedo * ((1.0 - _FlSailDay) * 0.08);                     // look 09: night floor (LOOK.night.sailFloor)
                float wk; c += BoatPatchAdd(i.positionWS, n, v, albedo, lerp(0.04.xxx, albedo, 0), float2(1, 1), wk);
                return float4(toneMapping(c), 1.0);
            }
            ENDHLSL
        }
        UsePass "Universal Render Pipeline/Lit/ShadowCaster"
        UsePass "Universal Render Pipeline/Lit/DepthOnly"
    }
    Fallback Off
}
