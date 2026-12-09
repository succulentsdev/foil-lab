// BoatLookDriver.cs — the per-frame inputs of boat.js's material patches (phase 6c): setDaylight's bounce / caustic / rim / nav-light colours,
// setSunDir's rim sun, the caustic clock and update()'s nav-light positions, as the globals FoilLabBoatPatch.hlsl reads (BoatLit, BoatSail).
// Put it on the boat's object. Day / night comes from EnvironmentView.Day (app.js calls boat.setDaylight(day ? 1 : 0)); the rim and sail
// back-light sun is the scene's directional light (the sun by day, the moon at night, as app.js passes them).
using UnityEngine;

namespace FoilLab
{
    public sealed class BoatLookDriver : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] EnvironmentView environment;
        [SerializeField] Light sun;   // optional: RenderSettings.sun when empty

        // look.js LOOK.boat / LOOK.night
        static readonly Color RimColor = Hex(0xffb070), NavRed = Hex(0xff2a1c), NavGreen = Hex(0x22ff6a);
        const float RimStrength = 0.55f, RimPower = 3f, NavRange = 4.5f, NavIntensity = 1.6f;
        // HULL.halfLength × 0.9, HULL.sheerBow + 0.06, HULL.centreZ (Hobie): boat.js's red (port) and green (starboard) bow lights
        static readonly Vector3 NavPortLocal = new Vector3(2.135f * 0.9f, 0.82f, 0.92f), NavStbdLocal = new Vector3(2.135f * 0.9f, 0.82f, -0.92f);   // Unity z = -web z

        static Color Hex(int rgb) => ((Color)new Color32((byte)(rgb >> 16 & 255), (byte)(rgb >> 8 & 255), (byte)(rgb & 255), 255)).linear;
        static float Smooth01(float x) { x = Mathf.Clamp01(x); return x * x * (3 - 2 * x); }
        static Vector4 V(Color c) => new Vector4(c.r, c.g, c.b, 0);

        /// <summary>Day (1) or night (0), as boat.js's setDaylight gets it.</summary>
        public float Daylight => environment != null && !environment.Day ? 0f : 1f;

        void LateUpdate()
        {
            float k = Daylight;
            var bnc = Color.Lerp(new Color(0.012f + 0.088f * k, 0.02f + 0.15f * k, 0.03f + 0.12f * k), new Color(0.3f * k + 0.012f, 0.18f * k + 0.02f, 0.07f * k + 0.03f), 0.28f * k);
            Shader.SetGlobalVector("_FlBncCol", V(bnc));
            Shader.SetGlobalVector("_FlCausCol", V(new Color(0.015f + 0.095f * k, 0.02f + 0.08f * k, 0.03f + 0.04f * k)));
            float nk = 1 - Smooth01(k * 3);   // the moon rim only once it is dark
            Shader.SetGlobalVector("_FlRimCol", V(new Color(0.131f * nk, 0.158f * nk, 0.21f * nk)));
            Shader.SetGlobalVector("_FlDayRim", V(RimColor * (RimStrength * k)));
            Shader.SetGlobalFloat("_FlRimPow", RimPower);
            var l = sun != null ? sun : RenderSettings.sun;
            var toSun = l != null ? -l.transform.forward : Vector3.up;
            Shader.SetGlobalVector("_FlRimSun", toSun);
            Shader.SetGlobalVector("_FlSailSun", toSun);
            Shader.SetGlobalFloat("_FlSailDay", k);
            float nav = k < 0.3f ? NavIntensity : 0f;   // nav lights at night only
            Shader.SetGlobalVector("_FlNavC0", V(NavRed * nav)); Shader.SetGlobalVector("_FlNavC1", V(NavGreen * nav));
            Shader.SetGlobalFloat("_FlNavR", NavRange);
            if (runner != null && runner.Sim != null)
            {
                Shader.SetGlobalFloat("_FlBncTime", (float)runner.Sim.Out.T); Shader.SetGlobalFloat("_FlSailTime", (float)runner.Sim.Out.T);
                runner.GetInterpolatedPose(out var pos, out var rot);
                Shader.SetGlobalVector("_FlNavP0", pos + rot * NavPortLocal); Shader.SetGlobalVector("_FlNavP1", pos + rot * NavStbdLocal);
            }
            else { Shader.SetGlobalFloat("_FlBncTime", Time.time); Shader.SetGlobalFloat("_FlSailTime", Time.time); }
        }
    }
}
