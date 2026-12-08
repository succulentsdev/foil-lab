// Palette.cs — palette.js: the Firewatch look's preset tables (PaletteData, generated) turned into the live palette P —
// colours (linear, as three's Color.setHex stores them with colour management on), numbers, the sun direction and the
// 64-texel fog ramp — by applyPreset (one look, no lerp: the Sky picker), setTimeOfDay (lerp between PRESET_ORDER stops),
// setWaterLook (water colour / flatness on top of the sky look) and setCpuGrade (phones: the grade pass's colour maths run
// on the palette colours). Upload() publishes it as the global shader uniforms the web shares by reference (PU):
// uP_<key>, uFwSunDir, uFwRamp, uFwWater. The maths is the web's, in double, JS rounding kept for the ramp bytes.
using System;
using System.Collections.Generic;
using UnityEngine;

namespace FoilLab
{
    public sealed class Palette
    {
        public const int RampW = 64;
        static readonly string[] CK = PaletteData.CKeys, NK = PaletteData.NKeys;

        public readonly double[][] C = new double[CK.Length][];   // linear rgb per CKeys entry
        public readonly double[] N = new double[NK.Length];
        public readonly double[] SunDir = { 0, 0.1, 1 };            // web frame
        public readonly byte[] Ramp = new byte[RampW * 4];
        public double TimeOfDay;
        public string Lut = "", Preset;
        public bool FwWater = true;                                  // the water toggle (firewatch / classic); not a preset key

        Dictionary<string, int> _wc = new Dictionary<string, int>();     // setWaterLook colour overrides (hex)
        Dictionary<string, double> _wn = new Dictionary<string, double>();
        bool _cpuGrade;
        Action _lastApply;
        Texture2D _rampTex;

        public Palette() { for (int i = 0; i < C.Length; i++) C[i] = new double[3]; ApplyPreset("morning"); }

        public static int Ci(string k) => Array.IndexOf(CK, k);
        public static int Ni(string k) => Array.IndexOf(NK, k);
        public double[] Col(string k) => C[Ci(k)];
        public double Num(string k) => N[Ni(k)];

        // three r160 Color.setHex with ColorManagement on: sRGB hex -> linear (SRGBToLinear)
        static double S2L(double c) => c < 0.04045 ? c * 0.0773993808 : Math.Pow(c * 0.9478672986 + 0.0521327014, 2.4);
        static void SetHex(double[] o, int hex)
        {
            o[0] = S2L(((hex >> 16) & 255) / 255.0); o[1] = S2L(((hex >> 8) & 255) / 255.0); o[2] = S2L((hex & 255) / 255.0);
        }
        static double Smooth(double x, double min, double max)   // three MathUtils.smoothstep(x, min, max)
        {
            if (x <= min) return 0; if (x >= max) return 1;
            x = (x - min) / (max - min); return x * x * (3 - 2 * x);
        }

        /// <summary>palette.js applyPreset: copy one named look (PRESETS or LOOKS_X) in, then the water overrides.</summary>
        public void ApplyPreset(string name)
        {
            if (!PaletteData.Looks.TryGetValue(name, out var X)) return;
            _lastApply = () => ApplyPreset(name);
            var A = X.Base != null ? PaletteData.Looks[X.Base] : X;
            bool isX = X.Base != null;
            int ci = Array.IndexOf(PaletteData.Order, name);
            TimeOfDay = ci >= 0 ? ci : Array.IndexOf(PaletteData.Order, X.Base);
            for (int k = 0; k < CK.Length; k++) SetHex(C[k], isX && X.C[k] >= 0 ? X.C[k] : A.C[k]);
            for (int k = 0; k < NK.Length; k++) N[k] = isX && !double.IsNaN(X.N[k]) ? X.N[k] : A.N[k];
            Lut = A.Lut ?? "";
            foreach (var kv in _wc) SetHex(C[Ci(kv.Key)], kv.Value);
            foreach (var kv in _wn) N[Ni(kv.Key)] = kv.Value;
            SetSun();
            CpuGrade();
            BuildRamp();
            Preset = name;
        }

        /// <summary>palette.js setWaterLook: { waterNear, waterFar } hex and { waterFlat } on top of the sky look; nulls clear.</summary>
        public void SetWaterLook(Dictionary<string, int> c, Dictionary<string, double> n)
        {
            _wc = c ?? new Dictionary<string, int>(); _wn = n ?? new Dictionary<string, double>();
            ApplyPreset(Preset ?? "morning");
        }

        /// <summary>palette.js setTimeOfDay: lerp (in linear) between the PRESET_ORDER stops; t in 0..3.</summary>
        public void SetTimeOfDay(double t)
        {
            _lastApply = () => SetTimeOfDay(t);
            var O = PaletteData.Order;
            t = Math.Min(Math.Max(double.IsNaN(t) ? 0 : t, 0), O.Length - 1);
            TimeOfDay = t;
            int i = Math.Min((int)Math.Floor(t), O.Length - 2); double f = t - i;
            var A = PaletteData.Looks[O[i]]; var B = PaletteData.Looks[O[i + 1]];
            var a = new double[3]; var b = new double[3];
            for (int k = 0; k < CK.Length; k++) { SetHex(a, A.C[k]); SetHex(b, B.C[k]); for (int j = 0; j < 3; j++) C[k][j] = a[j] + (b[j] - a[j]) * f; }
            for (int k = 0; k < NK.Length; k++) N[k] = A.N[k] + (B.N[k] - A.N[k]) * f;
            Lut = (f < 0.5 ? A : B).Lut ?? "";
            SetSun();
            CpuGrade();
            BuildRamp();
        }

        public void SetCpuGrade(bool on) { _cpuGrade = on; _lastApply?.Invoke(); }

        void SetSun()
        {
            double e = Num("sunElevation") * Math.PI / 180, az = Num("sunAzimuth") * Math.PI / 180, ce = Math.Cos(e);
            double x = Math.Sin(az) * ce, y = Math.Sin(e), z = Math.Cos(az) * ce, l = Math.Sqrt(x * x + y * y + z * z);
            if (l == 0) l = 1;
            SunDir[0] = x / l; SunDir[1] = y / l; SunDir[2] = z / l;
        }

        // the grade pass's colour maths on the palette colours (post.js createGradePass), phones only
        static readonly HashSet<string> GradeKeys = new HashSet<string> { "gradeLift", "gradeGain", "gradeShadow", "gradeHighlight" };
        void CpuGrade()
        {
            if (!_cpuGrade) return;
            for (int k = 0; k < CK.Length; k++) if (!GradeKeys.Contains(CK[k])) GradeColour(C[k]);
        }
        void GradeColour(double[] c)
        {
            double[] G = Col("gradeGain"), Lf = Col("gradeLift"), Sh = Col("gradeShadow"), Hi = Col("gradeHighlight");
            double gm = Num("gamma"); double ig = 1 / Math.Max(gm != 0 && !double.IsNaN(gm) ? gm : 1, 0.01);   // JS: n.gamma || 1
            double amt = Num("gradeAmount"); if (double.IsNaN(amt)) amt = 0;
            double sat = Num("saturation"); if (double.IsNaN(sat)) sat = 1;                                    // ?? 1
            double r = c[0] * G[0] + Lf[0] * (1 - c[0]), g = c[1] * G[1] + Lf[1] * (1 - c[1]), b = c[2] * G[2] + Lf[2] * (1 - c[2]);
            r = Math.Pow(Math.Max(r, 0), ig); g = Math.Pow(Math.Max(g, 0), ig); b = Math.Pow(Math.Max(b, 0), ig);
            double l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
            double ks = (1 - Gs(0, 0.25, l)) * amt, kh = Gs(0.3, 0.9, l) * amt;
            r += (r * Sh[0] * 3 - r) * ks; g += (g * Sh[1] * 3 - g) * ks; b += (b * Sh[2] * 3 - b) * ks;
            r += (r * Hi[0] * 1.1 - r) * kh; g += (g * Hi[1] * 1.1 - g) * kh; b += (b * Hi[2] * 1.1 - b) * kh;
            c[0] = Math.Max(r, 0); c[1] = Math.Max(g, 0); c[2] = Math.Max(b, 0);
        }
        static double Gs(double a, double b, double x) { double t = Math.Min(1, Math.Max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

        // 1D fog ramp: rgb = fog colour (linear), a = amount, indexed by sqrt(normalised view distance)
        void BuildRamp()
        {
            double[] fn = Col("fogNear"), fm = Col("fogMid"), ff = Col("fogFar"), fh = Col("fogHorizon"), sh = Col("skyHorizon");
            var stops = new (double u, double[] c, double a)[] { (0, fn, 0), (0.2, fn, 0.08), (0.45, fm, 0.3), (0.72, ff, 0.62), (1, fh, 1) };
            double s0 = Math.Sqrt(Num("fogStart") / Math.Max(Num("fogEnd"), 1)), dens = Num("fogDensity");
            var col = new double[3];
            for (int i = 0; i < RampW; i++)
            {
                double u = i / (double)(RampW - 1);
                int j = 0; while (j < stops.Length - 2 && u > stops[j + 1].u) j++;
                var s = stops[j]; var e = stops[j + 1];
                double t = Smooth(u, s.u, e.u), w = Math.Pow(u, 4) * 0.5;
                for (int q = 0; q < 3; q++) { col[q] = s.c[q] + (e.c[q] - s.c[q]) * t; col[q] += (sh[q] - col[q]) * w; }
                double amt = (s.a + (e.a - s.a) * t) * dens * Smooth(u, s0, s0 + 0.08);
                Ramp[i * 4] = B(col[0]); Ramp[i * 4 + 1] = B(col[1]); Ramp[i * 4 + 2] = B(col[2]); Ramp[i * 4 + 3] = B(amt);
            }
        }
        static byte B(double x) => (byte)Math.Floor(Math.Min(Math.Max(x, 0), 1) * 255 + 0.5);   // JS Math.round

        /// <summary>Publish P as the global uniforms the Firewatch shaders read (palette.js PU), in the web frame.</summary>
        public void Upload()
        {
            if (_rampTex == null)
                _rampTex = new Texture2D(RampW, 1, TextureFormat.RGBA32, false, true) { name = "FoilLab Fw Ramp", filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            _rampTex.SetPixelData(Ramp, 0); _rampTex.Apply(false, false);
            Shader.SetGlobalTexture("uFwRamp", _rampTex);
            Shader.SetGlobalVector("uFwSunDir", new Vector4((float)SunDir[0], (float)SunDir[1], (float)SunDir[2], 0));
            for (int k = 0; k < CK.Length; k++) Shader.SetGlobalVector("uP_" + CK[k], new Vector4((float)C[k][0], (float)C[k][1], (float)C[k][2], 0));
            for (int k = 0; k < NK.Length; k++) Shader.SetGlobalFloat("uP_" + NK[k], (float)N[k]);
            Shader.SetGlobalFloat("uFwWater", FwWater ? 1 : 0);
        }

        /// <summary>A palette colour as a Unity Color (sRGB-authored, as Light.color expects).</summary>
        public Color UnityColor(string k) { var c = Col(k); return new Color((float)c[0], (float)c[1], (float)c[2]).gamma; }

        public void Dispose() { if (_rampTex != null) UnityEngine.Object.Destroy(_rampTex); _rampTex = null; }
    }
}
