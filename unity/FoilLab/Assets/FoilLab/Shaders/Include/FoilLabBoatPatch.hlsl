// FoilLabBoatPatch.hlsl — boat.js's patchBounce (pass 4/5, look 07/09) for FoilLab/BoatLit: light bounced up off the lake and an animated
// caustic shimmer on faces near the water (or under it), the night moon rim and the sunset sun rim, the two nav lights as short-range point
// lights, and the wetter band above the hull's waterline. Everything is in world space (three computed it in view space; the dot
// products are the same). The globals are set per frame by BoatLookDriver (setDaylight / setSunDir / update's nav positions).
// Differences: the wet band scales the whole lit colour (three scales only direct + indirect diffuse), so a hull's specular dims with it.
#ifndef FOILLAB_BOAT_PATCH
#define FOILLAB_BOAT_PATCH

float3 _FlBncCol, _FlCausCol, _FlRimCol, _FlDayRim, _FlRimSun, _FlNavP0, _FlNavP1, _FlNavC0, _FlNavC1;
float _FlBncTime, _FlRimPow, _FlNavR;

float BncCaustic(float2 p, float t)
{
    float2 q = p; float c = 0.0;
    [unroll] for (int i = 0; i < 3; i++)
    {
        float fi = i;
        q += float2(sin(q.y * 1.7 + t * 1.3 + fi * 1.9), cos(q.x * 1.9 - t * 1.1 + fi * 2.7)) * 0.42;
        c += abs(sin(q.x * 2.3 + q.y * 1.7 + fi));
    }
    c /= 3.0;
    return pow(saturate(1.0 - c), 5.0) * 4.0;
}

/// Extra light on top of the PBR result (added), and the waterline darkening factor (wk, multiplies the sum).
/// diffuse = albedo × (1 − metalness); spec = three's specularColor (mix(0.04, albedo, metalness)); wet = (band m, darkening; y = 1: off).
float3 BoatPatchAdd(float3 posWS, float3 n, float3 v, float3 diffuse, float3 spec, float2 wet, out float wk)
{
    float y = posWS.y;
    float down = saturate(-n.y);
    float3 add = 0;
    if (y >= 0.0)
    {
        float nearW = exp(-y / 0.8);
        float bnc = (0.25 + 0.75 * down) * nearW;
        add += diffuse * _FlBncCol * bnc + spec * _FlBncCol * bnc * 0.35;
        float cs = BncCaustic(posWS.xz * 1.7, _FlBncTime) * saturate(0.3 + 0.9 * down) * exp(-y / 0.45);
        add += diffuse * _FlCausCol * cs;
    }
    else
    {
        float dep = exp(y / 1.4);
        float cs = BncCaustic(posWS.xz * 2.2, _FlBncTime * 1.2) * saturate(0.35 + 0.65 * n.y) * dep;
        add += diffuse * _FlCausCol * cs * 0.8;
    }
    float rimF = pow(1.0 - saturate(abs(dot(n, v))), 3.0);
    add += _FlRimCol * rimF * (0.35 + 0.65 * diffuse);
    {
        float behind = smoothstep(-0.1, 0.75, dot(-v, _FlRimSun));
        float rimD = pow(1.0 - saturate(abs(dot(n, v))), _FlRimPow);
        add += _FlDayRim * rimD * behind * (0.4 + 0.6 * diffuse);
    }
    [unroll] for (int i = 0; i < 2; i++)
    {
        float3 nd = (i == 0 ? _FlNavP0 : _FlNavP1) - posWS; float nl = length(nd);
        float na = pow(saturate(1.0 - nl / max(_FlNavR, 1e-3)), 2.0) / (1.0 + 4.0 * nl * nl);
        add += (i == 0 ? _FlNavC0 : _FlNavC1) * diffuse * na * (0.25 + 0.75 * saturate(dot(n, nd / max(nl, 1e-3))));
    }
    wk = 1.0;
    if (wet.y < 1.0) wk = lerp(1.0, wet.y, 1.0 - smoothstep(0.0, wet.x, y));
    return add;
}
#endif
