// Godrays.shader — godrays.js (three-good-godrays port) for URP, drawn by FoilLabGodraysFeature before post-processing
// (the web's GodraysPass sits between the scene draw and the bloom). Three passes, as the web's:
//   0  GODRAYS_FS: at 1/4 resolution, each pixel's view ray is clipped to the shoreline shadow box (shadows.js's wide
//      cascade: ±180 m around a point 70 m ahead of the boat, 50 .. 1000 m from its light, planes from Godrays.cs) and
//      to the water surface (y = 0, which writes no depth), the first 14 m kept clear; the rest is raymarched with
//      interleaved-gradient jitter, Beer-Lambert accumulation, a Mie-style forward phase toward the sun, a height falloff,
//      the box's edge fade and distance attenuation, and clouds.js's ellipsoids along the sun ray. Out: illum, linear depth.
//   1  BILATERAL_FS: 7x7 edge-preserving Gaussian on the illumination (depth kept in .a).
//   2  COMPOSITOR_FS: 4x4 joint-bilateral depth-aware upsample, clipped below the horizon and faded radially from the sun,
//      then mixed into the scene: mix(scene, color, b * 0.55) + color * b * addGain * sunset boost; three's dithering.
// The one change: the shadow test reads URP's main-light shadow map (its cascade at that point; the web raymarches the
// wide cascade's own map, which is where URP's map stands in throughout this port). Unity world frame throughout
// (Godrays.cs mirrors the web-frame inputs); the horizon line and the sun's screen point are in the GL viewport (y up),
// so each pixel is projected with the camera's GL view-projection (_GrVPgl) rather than read off the RT's uv.
Shader "Hidden/FoilLab/Godrays"
{
    HLSLINCLUDE
    #pragma target 4.5
    #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
    #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
    #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"
    #include "Packages/com.unity.render-pipelines.core/Runtime/Utilities/Blit.hlsl"

    #define CLOUD_MAX 32
    float4 _GrPlanes[6];                 // fNormals (xyz) / fConstants (w), as godrays.js updateMatrices
    float4 _GrBoxC;                      // box centre (shadows.js wide.centre)
    float4 _GrBoxAx, _GrBoxAy, _GrBoxDir;// light-camera x / y (w: half extents) and the direction toward the light
    float4 _GrLight;                     // xyz light position (centre + dir x 700); w unused
    float4 _GrDepthRange;                // light camera near, far
    float4 _GrP0;                        // density, maxDensity, distanceAttenuation, shadowTexelWorldSize
    float4 _GrP1;                        // stepSize, minSteps, maxSteps, cascade count
    float4 _GrPhase;                     // phasePower, phaseFloor, heightFalloff
    float4 _GrSunDir;                    // toward the sun (or moon)
    float4 _GrCloudC[CLOUD_MAX];
    float4 _GrCloudR[CLOUD_MAX];
    float _GrCloudN;
    float4 _GrColor;                     // compositor colour (linear), w = addGain
    float4 _GrScreen;                    // sun screen uv (GL), horizon uv y, sun elevation
    float4 _GrLowRes;                    // godrays target size (w, h), full size (w, h)
    float _GrBSigma, _GrAspect;
    float4x4 _GrVPgl;                    // camera.projectionMatrix * worldToCameraMatrix (GL convention, y up)
    TEXTURE2D_X(_GrTex);

    float LinearDepthAt(float2 uv) { return LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams); }

    float3 WorldAt(float2 uv)
    {
        #if UNITY_REVERSED_Z
            float depth = SampleSceneDepth(uv);
        #else
            float depth = lerp(UNITY_NEAR_CLIP_VALUE, 1, SampleSceneDepth(uv));
        #endif
        return ComputeWorldSpacePosition(uv, depth, UNITY_MATRIX_I_VP);
    }
    ENDHLSL

    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" }
        ZWrite Off ZTest Always Blend Off Cull Off

        Pass
        {
            Name "FoilLabGodraysIllum"
            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag

            // 1 = sun reaches p; 0 = a cloud ellipsoid sits on the ray from p toward the sun (clouds.js)
            float cloudLit(float3 p)
            {
                float3 L = normalize(_GrSunDir.xyz);
                float o = 0.0;
                for (int i = 0; i < CLOUD_MAX; i++)
                {
                    if (i >= (int)_GrCloudN) break;
                    float4 c = _GrCloudC[i];
                    float3 r = _GrCloudR[i].xyz;
                    if (p.y > c.y + r.y) continue;
                    float3 oc = (p - c.xyz) / r;
                    float3 d = L / r;
                    float t = max(-dot(oc, d) / dot(d, d), 0.0);
                    o = max(o, (1.0 - smoothstep(0.6, 1.0, length(oc + d * t))) * c.w);
                }
                return 1.0 - o;
            }

            // godrays.js inShadow: x = shadowed (1 outside the box), y = distance from the light, z = the box's edge fade
            float3 inShadow(float3 p)
            {
                float3 q = p - _GrBoxC.xyz;
                float lightDist = dot(_GrLight.xyz - p, _GrBoxDir.xyz);
                float3 uvz = float3(dot(q, _GrBoxAx.xyz) / _GrBoxAx.w * 0.5 + 0.5, dot(q, _GrBoxAy.xyz) / _GrBoxAy.w * 0.5 + 0.5,
                                    (lightDist - _GrDepthRange.x) / (_GrDepthRange.y - _GrDepthRange.x));
                if (any(uvz < 0.0) || any(uvz > 1.0)) return float3(1.0, 0.0, 0.0);
                float edgeD = min(min(uvz.x, 1.0 - uvz.x), min(uvz.y, 1.0 - uvz.y));
                float edgeFade = smoothstep(0.0, 0.06, edgeD);
                // URP's main-light map in place of the wide cascade's (hard compare, as the web's single tap)
                int ci = _GrP1.w > 1.5 ? (int)ComputeCascadeIndex(p) : 0;
                float lit = 1.0;
                if (ci < 4)
                {
                    float4 sc = mul(_MainLightWorldToShadow[ci], float4(p, 1.0));
                    if (sc.z > 0.0 && sc.z < 1.0) lit = SAMPLE_TEXTURE2D_SHADOW(_MainLightShadowmapTexture, sampler_LinearClampCompare, sc.xyz);
                }
                return float3(1.0 - lit, lightDist, edgeFade);
            }

            float sdPlane(float3 p, float3 n, float h) { return dot(p, n) + h; }

            float4 Frag(Varyings i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float2 uv = i.texcoord;
                float linearDepth = LinearDepthAt(uv);
                float3 worldPos = WorldAt(uv);
                float3 cameraPos = _WorldSpaceCameraPos;
                float3 direction = normalize(worldPos - cameraPos);
                float distToTarget = distance(worldPos, cameraPos);

                float tEntry = 0.0;
                float tExit = distToTarget;
                // the lake writes no depth: end rays at the water surface (y = 0)
                if (cameraPos.y > 0.0 && direction.y < -1e-4)
                {
                    float tWater = -cameraPos.y / direction.y;
                    if (tWater > 0.0) tExit = min(tExit, tWater);
                }
                bool missed = false;
                for (int k = 0; k < 6; k++)
                {
                    float denom = dot(_GrPlanes[k].xyz, direction);
                    float dist = sdPlane(cameraPos, _GrPlanes[k].xyz, _GrPlanes[k].w);
                    if (abs(denom) < 1e-6) { if (dist > 0.0) { missed = true; break; } }
                    else
                    {
                        float t = -dist / denom;
                        if (denom < 0.0) tEntry = max(tEntry, t);
                        else tExit = min(tExit, t);
                    }
                }
                if (missed || tEntry >= tExit) return float4(0, 0, 0, linearDepth);
                tEntry = max(tEntry, 14.0);   // the foreground air around the boat stays clear
                if (tEntry >= tExit) return float4(0, 0, 0, linearDepth);

                float startOffset = tEntry > 0.0 ? 0.001 : 0.0;
                float3 startPos = cameraPos + (tEntry + startOffset) * direction;
                float3 endPos = cameraPos + tExit * direction;
                float rayLength = distance(startPos, endPos);
                float densityFactor = rayLength * _GrP0.x;
                float cosSun = max(dot(direction, normalize(_GrSunDir.xyz)), 1e-4);
                float phase = lerp(_GrPhase.y, 1.0, pow(cosSun, _GrPhase.x));

                float effectiveStepSize = max(_GrP1.x, _GrP0.w * 0.5);
                float baseSteps = _GrP1.x > 0.0 ? clamp(rayLength / effectiveStepSize, _GrP1.y, _GrP1.z) : 48.0;
                float2 fc = i.positionCS.xy;
                float noise = frac(52.9829189 * frac(0.06711056 * fc.x + 0.00583715 * fc.y));
                float samplesFloat = max(1.0, floor(baseSteps + ((baseSteps / 8.0) + 2.0) * noise + 0.5));
                int samples = (int)clamp(samplesFloat, 1.0, 128.0);
                float earlyOutThreshold = -log(max(1.0 - _GrP0.y, 1e-4)) * samplesFloat;
                float invHF = 1.0 / max(_GrPhase.z, 1.0);
                float lightFar = _GrDepthRange.y;
                float illum = 0.0;
                for (int s = 0; s < 128; s++)
                {
                    if (s >= samples) break;
                    float3 samplePos = lerp(startPos, endPos, (s + noise) / samplesFloat);
                    float3 si = inShadow(samplePos);
                    float shadowAmount = (1.0 - si.x) * si.z * cloudLit(samplePos);
                    float hWeight = exp(-max(samplePos.y, 0.0) * invHF);
                    float attenBase = clamp(1.0 - si.y / max(lightFar, 1.0), 1e-4, 1.0);
                    float atten = pow(attenBase, _GrP0.z);
                    illum += shadowAmount * hWeight * phase * densityFactor * atten;
                    if (illum > earlyOutThreshold) break;
                }
                illum = max(illum / samplesFloat, 0.0);
                return float4((float3)clamp(1.0 - exp(-illum), 0.0, _GrP0.y), linearDepth);
            }
            ENDHLSL
        }

        Pass
        {
            Name "FoilLabGodraysBilateral"
            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag

            float normpdf(float x, float sigma) { return 0.39894 * exp(-0.5 * x * x / (sigma * sigma)) / sigma; }

            float4 Frag(Varyings i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                static const float kernel[7] = { 0.0, 0.3910404587, 0.3969502784, 0.39894, 0.3969502784, 0.3910404587, 0.0 };
                int2 maxCoord = max(int2(_GrLowRes.xy) - 1, int2(0, 0));
                int2 fragCoord = clamp(int2(i.positionCS.xy), int2(0, 0), maxCoord);
                float4 centerSample = LOAD_TEXTURE2D_X(_BlitTexture, fragCoord);
                float c = centerSample.r;
                float finalValue = 0.0, totalFactor = 0.0;
                float bZ = 1.0 / normpdf(0.0, _GrBSigma);
                for (int a = -3; a <= 3; ++a)
                    for (int b = -3; b <= 3; ++b)
                    {
                        int2 sc = clamp(fragCoord + int2(a, b), int2(0, 0), maxCoord);
                        float cc = LOAD_TEXTURE2D_X(_BlitTexture, sc).r;
                        float factor = normpdf(cc - c, _GrBSigma) * bZ * kernel[3 + b] * kernel[3 + a];
                        totalFactor += factor;
                        finalValue += factor * cc;
                    }
                return float4((float3)(totalFactor > 0.0 ? finalValue / totalFactor : c), centerSample.a);
            }
            ENDHLSL
        }

        Pass
        {
            Name "FoilLabGodraysComposite"
            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #define JBU_EXTENT 1
            #define JBU_SPATIAL_SIGMA 1.0
            #define JBU_DEPTH_SIGMA 0.02

            // three's dithering_fragment
            float rand3(float2 uv) { float dt = dot(uv, float2(12.9898, 78.233)), sn = fmod(dt, PI); return frac(sin(sn) * 43758.5453); }

            float4 Frag(Varyings i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float2 vUv = i.texcoord;
                float correctDepth = LinearDepthAt(vUv);
                float2 gres = max(_GrLowRes.xy, float2(1, 1));
                float2 texelSize = 1.0 / gres;
                float2 texelPos = vUv * gres - 0.5;
                float2 base = floor(texelPos);
                float2 f = texelPos - base;
                float totalWeight = 0.0, totalIllum = 0.0;
                for (int y = -JBU_EXTENT; y <= 1 + JBU_EXTENT; y++)
                    for (int x = -JBU_EXTENT; x <= 1 + JBU_EXTENT; x++)
                    {
                        float2 sampleUv = clamp((base + float2(x, y) + 0.5) * texelSize, 0.001, 0.999);
                        float4 data = SAMPLE_TEXTURE2D_X_LOD(_GrTex, sampler_PointClamp, sampleUv, 0);
                        float2 d = float2(x, y) - f;
                        float spatialW = exp(-dot(d, d) / (2.0 * JBU_SPATIAL_SIGMA * JBU_SPATIAL_SIGMA));
                        float depthDiff = (data.a - correctDepth) / max(correctDepth, 0.001);
                        float depthW = exp(-0.5 * depthDiff * depthDiff / (JBU_DEPTH_SIGMA * JBU_DEPTH_SIGMA));
                        float w = spatialW * depthW;
                        totalWeight += w;
                        totalIllum += data.r * w;
                    }
                float bestChoice = clamp(totalWeight > 0.0 ? totalIllum / totalWeight : 0.0, 0.0, 1.0);

                // this pixel in the GL viewport (y up), as the web's vUv
                float4 ph = mul(_GrVPgl, float4(WorldAt(vUv), 1.0));
                float2 uvGL = ph.xy / ph.w * 0.5 + 0.5;
                float horizonMask = smoothstep(_GrScreen.z - 0.005, _GrScreen.z + 0.03, uvGL.y);   // clip rays below the horizon
                float2 toSun = (uvGL - _GrScreen.xy) * float2(_GrAspect, 1.0);
                float radialFalloff = pow(clamp(1.0 - length(toSun), 0.0, 1.0), 2.5);
                bestChoice *= horizonMask * radialFalloff;

                float4 diffuse = SAMPLE_TEXTURE2D_X_LOD(_BlitTexture, sampler_PointClamp, vUv, 0);
                float sunsetBoost = 1.0 + 1.6 * smoothstep(0.28, 0.0, _GrScreen.w);
                float3 scattered = lerp(max(diffuse.rgb, 0.0), _GrColor.rgb, bestChoice * 0.55) + _GrColor.rgb * (bestChoice * _GrColor.w * sunsetBoost);
                float3 shift = float3(0.25, -0.25, 0.25) / 255.0;
                scattered += lerp(2.0 * shift, -2.0 * shift, rand3(i.positionCS.xy));
                return float4(scattered, diffuse.a);
            }
            ENDHLSL
        }
    }
    Fallback Off
}
