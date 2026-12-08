// Godrays.cs — what post.js, app.js, shadows.js and firewatchAtmosphere.js do around godrays.js's GodraysPass, for
// FoilLabGodraysFeature / Hidden/FoilLab/Godrays. Owned by EnvironmentView (Frame from its LateUpdate).
//  - On: the web builds the pass with the composer (desktop, WebGL2, ?godrays not 0), so here: not Lite, the light casts
//    shadows, maxDensity > 0.001.
//  - Parameters: look.js LOOK.godrays (density 0.02 — the graphics panel's God rays slider —, maxDensity 0.34, colour
//    #ffecc2, addGain 0.5, phase 3.2 / 0.16, height falloff 60 m, 1/4 resolution, steps 1.8 m in 16 .. 32, blur 0.08).
//    By night post.setMode('night'): colour #6c92cc, density 0.006, maxDensity 0.16. By day with the Firewatch layer,
//    fw.update's tint: the palette's shaftColor, addGain 0.1 + 0.6 x shaftStrength. Difference: back to day restores
//    the day density / maxDensity / colour (the web keeps the night values after a round trip, which reads as a bug).
//  - The sun: env.moonDir (app.js setGodraysSun), the light: shadows.js's wide cascade, rebuilt here from its rule —
//    a box ±180 m (look.js shadow.world.half) square on the ground around the boat pushed 70 m ahead along the camera's
//    level view, texel-snapped in light space (4096²), light-space height x max(sin elevation, 0.25), light at 700 m
//    along the sun, near 50 m, far 1000 m; moved when the snapped centre shifts > 15 m, the sun turns, or after 3 s.
//    godrays.js updateMatrices then clamps the far plane by the distance attenuation and takes the six planes.
//  - Clouds: clouds.js CLOUD_U from the Firewatch layer's cloud field (by day, when it is on).
// Everything is computed in the web frame and handed to the shader in Unity's (z mirrored).
using UnityEngine;
using UnityEngine.Rendering.Universal;

namespace FoilLab
{
    public sealed class Godrays
    {
        /// <summary>The camera the feature draws for, and whether it runs this frame.</summary>
        public static Camera ViewCamera { get; private set; }
        public static bool Active { get; private set; }
        public static float ResolutionScale { get; private set; } = 0.25f;

        // look.js LOOK.godrays
        public float Density = 0.02f;   // the God rays slider (app.js onLook 'godraysDensity')
        const float DayMaxDensity = 0.34f, DistanceAttenuation = 0.3f, DayAddGain = 0.5f, PhasePower = 3.2f, PhaseFloor = 0.16f,
            HeightFalloff = 60f, StepSize = 1.8f, MinSteps = 16f, MaxSteps = 32f, BlurVariance = 0.08f;
        const int DayColor = 0xffecc2, NightColor = 0x6c92cc;
        const float NightDensity = 0.006f, NightMaxDensity = 0.16f;
        // shadows.js WIDE_DEFAULTS with look.js shadow.world
        const double Half = 180, Ahead = 70, Step = 15, MaxAge = 3, MinSinEl = 0.25, LightDistance = 700, DepthFront = 650, DepthBack = 300;
        const int MapSize = 4096;

        V _centre, _lastDir = new V(0, 0, 0);
        double _age = double.PositiveInfinity;
        bool _dirty = true;
        readonly Vector4[] _planes = new Vector4[6], _cc = new Vector4[CloudData.CloudMax], _cr = new Vector4[CloudData.CloudMax];

        struct V
        {
            public double x, y, z;
            public V(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
            public static V operator +(V a, V b) => new V(a.x + b.x, a.y + b.y, a.z + b.z);
            public static V operator -(V a, V b) => new V(a.x - b.x, a.y - b.y, a.z - b.z);
            public static V operator *(V a, double s) => new V(a.x * s, a.y * s, a.z * s);
            public double Dot(V b) => x * b.x + y * b.y + z * b.z;
            public V Cross(V b) => new V(y * b.z - z * b.y, z * b.x - x * b.z, x * b.y - y * b.x);
            public double Len => System.Math.Sqrt(Dot(this));
            public V Norm { get { double l = Len; return l > 0 ? this * (1 / l) : this; } }
            public Vector4 U(float w = 0) => new Vector4((float)x, (float)y, (float)-z, w);   // to Unity
        }

        static Color Hex(int h) => new Color(((h >> 16) & 255) / 255f, ((h >> 8) & 255) / 255f, (h & 255) / 255f).linear;   // THREE.Color(hex)

        /// <summary>One frame. sunWeb: env.moonDir; boat: the boat's x / z (web frame).</summary>
        public void Frame(bool day, bool mobile, Camera cam, Light light, Vector3 sunWeb, double boatX, double boatZ, FirewatchView fw, float dt)
        {
            ViewCamera = cam;
            Active = false;
            if (cam == null || mobile || light == null || light.shadows == LightShadows.None || sunWeb.sqrMagnitude < 1e-8f) return;

            // parameters for this mode
            float maxDensity = day ? DayMaxDensity : NightMaxDensity;
            float density = day ? Density : NightDensity;
            Color color = Hex(day ? DayColor : NightColor);
            float addGain = DayAddGain;
            if (day && fw != null && fw.ShaftTint(out var sc, out var gain)) { color = sc; addGain = gain; }
            if (maxDensity <= 0.001f) return;
            Active = true;

            // shadows.js wide cascade
            var dir = new V(sunWeb.x, sunWeb.y, sunWeb.z).Norm;
            var up = new V(0, 1, 0);
            var ax = up.Cross(dir); if (ax.Dot(ax) < 1e-8) ax = new V(1, 0, 0); ax = ax.Norm;
            var ay = dir.Cross(ax).Norm;
            double sinEl = System.Math.Max(MinSinEl, System.Math.Abs(dir.y));
            var f = cam.transform.forward;
            var P = new V(boatX, 0, boatZ);
            var fwd = new V(f.x, 0, -f.z);
            if (fwd.Dot(fwd) > 1e-6) P = P + fwd.Norm * Ahead;
            double hx = Half, hy = Half * sinEl, tx = 2 * hx / MapSize, ty = 2 * hy / MapSize;
            double px = System.Math.Round(P.Dot(ax) / tx) * tx, py = System.Math.Round(P.Dot(ay) / ty) * ty, pz = P.Dot(dir);
            P = ax * px + ay * py + dir * pz;
            _age += dt;
            bool sunMoved = _lastDir.Dot(dir) < 0.99999;
            if (_dirty || sunMoved || (P - _centre).Len > Step || _age > MaxAge)
            {
                _centre = P; _lastDir = dir; _age = 0; _dirty = false;
            }
            var C = _centre;
            var L = C + dir * LightDistance;
            double near = System.Math.Max(1, LightDistance - DepthFront), far = LightDistance + DepthBack;
            // godrays.js: far plane clamped where the distance attenuation has fallen to 0.5 %
            double effFar = DistanceAttenuation <= 0 ? far : System.Math.Min(far, far * (1 - System.Math.Pow(0.005, 1 / DistanceAttenuation)));
            // the box's inward planes n.p + c >= 0, handed over as the web's (fNormals = -n, fConstants = -c)
            void Plane(int i, V n, double c) { var u = n.U(); _planes[i] = new Vector4(-u.x, -u.y, -u.z, (float)-c); }
            Plane(0, ax * -1, ax.Dot(C) + hx); Plane(1, ax, -ax.Dot(C) + hx);
            Plane(2, ay * -1, ay.Dot(C) + hy); Plane(3, ay, -ay.Dot(C) + hy);
            Plane(4, dir * -1, L.Dot(dir) - near);   // lightDist >= near
            Plane(5, dir, effFar - L.Dot(dir));      // lightDist <= effFar

            Shader.SetGlobalVectorArray("_GrPlanes", _planes);
            Shader.SetGlobalVector("_GrBoxC", C.U());
            Shader.SetGlobalVector("_GrBoxAx", ax.U((float)hx));
            Shader.SetGlobalVector("_GrBoxAy", ay.U((float)hy));
            Shader.SetGlobalVector("_GrBoxDir", dir.U());
            Shader.SetGlobalVector("_GrLight", L.U());
            Shader.SetGlobalVector("_GrDepthRange", new Vector4((float)near, (float)far, 0, 0));
            var asset = UniversalRenderPipeline.asset;
            int cascades = asset != null ? asset.shadowCascadeCount : 1;
            Shader.SetGlobalVector("_GrP0", new Vector4(density, maxDensity, DistanceAttenuation, (float)(2 * Half / MapSize)));
            Shader.SetGlobalVector("_GrP1", new Vector4(StepSize, MinSteps, MaxSteps, cascades));
            Shader.SetGlobalVector("_GrPhase", new Vector4(PhasePower, PhaseFloor, HeightFalloff, 0));
            Shader.SetGlobalVector("_GrSunDir", dir.U());
            int n = fw != null ? fw.CloudOccluders(_cc, _cr) : 0;
            Shader.SetGlobalVectorArray("_GrCloudC", _cc);
            Shader.SetGlobalVectorArray("_GrCloudR", _cr);
            Shader.SetGlobalFloat("_GrCloudN", n);
            Shader.SetGlobalFloat("_GrBSigma", BlurVariance);

            // compositor: tint, sun elevation, horizon and sun in the GL viewport (y up)
            Shader.SetGlobalVector("_GrColor", new Vector4(color.r, color.g, color.b, addGain));
            var Lu = (Vector3)L.U();
            var sunVp = cam.WorldToViewportPoint(Lu);
            var cp = cam.transform.position;
            var hf = new Vector3(f.x, 0, f.z);
            hf = hf.sqrMagnitude < 1e-6f ? Vector3.forward : hf.normalized;   // three: (0, 0, -1) in the web frame
            var hp = cp + hf * 500f; hp.y = 0;
            var horVp = cam.WorldToViewportPoint(hp);
            Shader.SetGlobalVector("_GrScreen", new Vector4(sunVp.x, sunVp.y, horVp.y, Mathf.Max(0, (float)dir.y)));
            Shader.SetGlobalFloat("_GrAspect", cam.pixelHeight > 0 ? (float)cam.pixelWidth / cam.pixelHeight : 1f);
            Shader.SetGlobalMatrix("_GrVPgl", cam.projectionMatrix * cam.worldToCameraMatrix);
        }

        /// <summary>Stops the feature (EnvironmentView disabled or destroyed).</summary>
        public static void Stop() { Active = false; ViewCamera = null; }
    }
}
