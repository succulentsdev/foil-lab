// WaveModel.cs — waves.js: the shared lake-wave model. One source of truth for the water shader and the physics, so the
// boat rides exactly the waves that are drawn. World frame: +y up, lake level y = 0 (the web build's frame; SimToUnity
// mirrors z for the scene). Each component is a Gerstner wave:
//   surface point p0 -> p0 + (−ha·dir·sinθ, a·cosθ),  θ = k·(dir·p0) − ωt + φ
// Spectra: Jonswap (look 40, the default), Gerstner4 (look 36's four NW chop waves + short classic chop), Classic (the
// original 10-component calm / chop sea).
using System;
using System.Collections.Generic;

namespace FoilLab.Sim
{
    public enum WaveSpectrum { Jonswap, Gerstner4, Classic }
    public enum WaveMode { Calm, Chop }

    /// <summary>What the physics needs from a sea (FoilSim samples it at hull points and foil sections).</summary>
    public interface IWaveField
    {
        bool PhysicsSync { get; }
        double HeightAt(double x, double z, double t, bool phys);
        void VelocityAt(double x, double y, double z, double t, bool phys, out double vx, out double vy, out double vz);
        void SetPhysLength(double L);
    }

    public sealed class WaveModel : IWaveField
    {
        public const int NW = 14;   // shader / physics slots
        const double G = SimMath.G, D2R = SimMath.D2R, KT = SimMath.KT;
        static double Clamp(double v, double a, double b) => SimMath.Clamp(v, a, b);

        // [wavelength m, direction offset from the wind (deg), phase, calm amp m @14 kt, chop amp m @12.5 kt]
        static readonly double[][] COMP =
        {
            new[] { 9.0, 0, 0.0, 0.010, 0.045 }, new[] { 6.5, -12, 2.3, 0.012, 0.075 }, new[] { 5.2, 22, 1.7, 0.012, 0.060 },
            new[] { 4.0, -30, 4.2, 0.012, 0.045 }, new[] { 3.1, 40, 0.9, 0.011, 0.035 }, new[] { 2.4, -50, 2.9, 0.010, 0.025 },
            new[] { 1.7, 15, 5.1, 0.008, 0.016 }, new[] { 1.2, 65, 3.3, 0.005, 0.010 }, new[] { 0.8, -70, 0.4, 0.003, 0.006 },
            new[] { 0.5, 30, 1.1, 0.002, 0.004 },
        };
        static readonly double REF_CALM = 14 * KT, REF_CHOP = 12.5 * KT;

        /// <summary>look 36: four NW chop waves [wavelength, steepness Q, amplitude @10 kt, dir x, dir z].</summary>
        public static readonly double[][] WAVES =
        {
            new[] { 5.2, 0.16, 0.075, 0.71, 0.71 }, new[] { 3.4, 0.14, 0.048, 0.86, 0.51 },
            new[] { 2.1, 0.12, 0.028, 0.52, 0.85 }, new[] { 1.3, 0.10, 0.015, 0.78, 0.62 },
        };
        public const double PHYS_L = 2.6;
        public static double PhysResponse(double lambda) => 1 / (1 + (PHYS_L / lambda) * (PHYS_L / lambda));
        public const double SHALLOW_FADE = 0.5;
        public static double WindFactorOf(double knots) => Clamp((knots - 4) / 16, 0, 1);
        static readonly double CHOP_REF = 0.25 + 1.1 * Clamp((10.0 - 4) / 16, 0, 1);
        public static double ChopScale(double knots) => (0.25 + 1.1 * WindFactorOf(knots)) / CHOP_REF;
        public static double DepthFadeOf(double depth) { double t = Clamp(depth / SHALLOW_FADE, 0, 1); return t * t * (3 - 2 * t); }

        // ---- look 40: JONSWAP-sampled directional sea ----
        public static class SEA
        {
            public const double WindKt = 10, FetchKm = 8, Gamma = 3.3, DirX = 0.71, DirZ = 0.71, LamMax = 10, LamMin = 0.8;
            public const uint Seed = 40;
            public const double SMax = 10, Choppiness = 1.0, MaxKH = 0.7, ChopGain = 1.35;
        }

        public readonly struct SeaComp
        {
            public readonly double lam, k, om, dx, dz, a, ph, spread;
            public SeaComp(double lam, double k, double om, double dx, double dz, double a, double ph, double spread)
            { this.lam = lam; this.k = k; this.om = om; this.dx = dx; this.dz = dz; this.a = a; this.ph = ph; this.spread = spread; }
        }

        public static readonly SeaComp[] JONSWAP_SEA = JonswapSea();

        static SeaComp[] JonswapSea()
        {
            double U = SEA.WindKt * KT, F = SEA.FetchKm * 1000, X = Math.Min(G * F / (U * U), 2.17e4);
            double alpha = 0.076 * Math.Pow(X, -0.22), wp = 22 * (G / U) * Math.Pow(X, -0.33);
            Func<double, double> Sw = (w) =>
            {
                if (w <= 0) return 0;
                double sg = w <= wp ? 0.07 : 0.09, dd = w - wp, r = Math.Exp(-(dd * dd) / (2 * sg * sg * wp * wp));
                return alpha * G * G / Math.Pow(w, 5) * Math.Exp(-1.25 * Math.Pow(wp / w, 4)) * Math.Pow(SEA.Gamma, r);
            };
            uint seed = SEA.Seed;
            Func<double> rnd = () => { unchecked { seed = seed * 1664525u + 1013904223u; } return (seed + 0.5) / 4294967296.0; };
            Func<double, double> om = (l) => Math.Sqrt(2 * Math.PI * G / l);
            double w0 = om(SEA.LamMax), w1 = om(SEA.LamMin), bse = Math.Atan2(SEA.DirZ, SEA.DirX);
            var outp = new SeaComp[NW];
            const int M = 721;
            var tab = new double[M];
            for (int i = 0; i < NW; i++)
            {
                double a0 = w0 * Math.Pow(w1 / w0, (double)i / NW), a1 = w0 * Math.Pow(w1 / w0, (double)(i + 1) / NW), wc = Math.Sqrt(a0 * a1);
                double e = 0, dw = (a1 - a0) / 200; for (int j = 0; j < 200; j++) e += Sw(a0 + (j + 0.5) * dw) * dw;
                double k = wc * wc / G, lam = 2 * Math.PI / k;
                double sx = Math.Max(1, wc <= wp ? SEA.SMax * Math.Pow(wc / wp, 5) : SEA.SMax * Math.Pow(wc / wp, -2.5));
                double acc = 0;
                for (int j = 0; j < M; j++) { double th = -Math.PI + 2 * Math.PI * j / (M - 1); acc += Math.Pow(Math.Abs(Math.Cos(th / 2)), 2 * sx); tab[j] = acc; }
                double u = ((i * 0.618034 + rnd() * 0.35) % 1) * acc;
                int jj = 0; while (jj < M - 1 && tab[jj] < u) jj++;
                double ang = bse - Math.PI + 2 * Math.PI * jj / (M - 1);
                double ph = rnd() * 2 * Math.PI;
                outp[i] = new SeaComp(lam, k, Math.Sqrt(G * k), Math.Cos(ang), Math.Sin(ang), Math.Sqrt(2 * e), ph, sx);
            }
            return outp;
        }

        /// <summary>Stateless sea sample (waves.js sampleWaveSurface) at wind `windSpeed` kt and water depth m.</summary>
        public static void SampleWaveSurface(WaveSpectrum spec, double x, double z, double time, double windSpeed, double depth,
            out double height, out V3 normal, out V3 orbitalVelocity)
        {
            double sc = ChopScale(windSpeed) * DepthFadeOf(depth);
            int n = spec == WaveSpectrum.Jonswap ? NW : WAVES.Length;
            var k = new double[n]; var om = new double[n]; var dx = new double[n]; var dz = new double[n]; var ph = new double[n]; var a = new double[n]; var ha = new double[n];
            if (spec == WaveSpectrum.Jonswap)
            {
                double kh0 = 0;
                for (int i = 0; i < n; i++)
                {
                    var c = JONSWAP_SEA[i];
                    k[i] = c.k; om[i] = c.om; dx[i] = c.dx; dz[i] = c.dz; ph[i] = c.ph; a[i] = c.a * sc; ha[i] = SEA.Choppiness * c.a * sc;
                    kh0 += k[i] * ha[i];
                }
                if (kh0 > SEA.MaxKH) for (int i = 0; i < n; i++) ha[i] *= SEA.MaxKH / kh0;
            }
            else
            {
                double kh = 0;
                for (int i = 0; i < n; i++)
                {
                    var w = WAVES[i];
                    double kk = 2 * Math.PI / w[0], nn = SimMath.OrElse(SimMath.Hypot(w[3], w[4]), 1);
                    k[i] = kk; om[i] = Math.Sqrt(G * kk); dx[i] = w[3] / nn; dz[i] = w[4] / nn; ph[i] = 0; a[i] = w[2] * sc; ha[i] = w[1] / kk * sc;
                    kh += k[i] * ha[i];
                }
                double hk = kh > 0.85 ? 0.85 / kh : 1;
                for (int i = 0; i < n; i++) ha[i] *= hk;
            }
            void Disp(double px, double pz, out double ox, out double oy, out double oz)
            {
                ox = 0; oy = 0; oz = 0;
                for (int i = 0; i < n; i++)
                {
                    double th = k[i] * (dx[i] * px + dz[i] * pz) - om[i] * time + ph[i], s = Math.Sin(th), c = Math.Cos(th);
                    ox -= ha[i] * dx[i] * s; oz -= ha[i] * dz[i] * s; oy += a[i] * c;
                }
            }
            double HAt(double qx, double qz)
            {
                double px = qx, pz = qz, ox, oy, oz;
                for (int i = 0; i < 3; i++) { Disp(px, pz, out ox, out oy, out oz); px = qx - ox; pz = qz - oz; }
                Disp(px, pz, out ox, out oy, out oz); return oy;
            }
            height = HAt(x, z);
            const double e = 0.1;
            double gx = (HAt(x + e, z) - HAt(x - e, z)) / (2 * e), gz = (HAt(x, z + e) - HAt(x, z - e)) / (2 * e), il = 1 / SimMath.Hypot(gx, 1, gz);
            normal = new V3(-gx * il, il, -gz * il);
            double vx = 0, vy = 0, vz = 0;
            for (int i = 0; i < n; i++)
            {
                double th = k[i] * (dx[i] * x + dz[i] * z) - om[i] * time + ph[i], ee = a[i] * om[i] * Math.Exp(k[i] * Math.Min(0, height));
                vx += ee * Math.Cos(th) * dx[i]; vz += ee * Math.Cos(th) * dz[i]; vy += ee * Math.Sin(th);
            }
            orbitalVelocity = new V3(vx, vy, vz);
        }

        // ---------------------------------------------------------------- live sea (createWaves)
        sealed class W
        {
            public double lam, k, om, off, ph, dx, dz, a, ha, pf;
            public bool isFixed, empty;
            public int js = -1;     // JONSWAP_SEA index
            public int g4 = -1;     // WAVES index
        }

        public readonly WaveSpectrum Spectrum;
        readonly bool _js, _g4;
        readonly W[] _w = new W[NW];
        readonly List<W> _active = new List<W>(NW);
        Func<double, double, double> _depthFn;

        WaveMode _mode;
        double _mix, _scaleCalm = 1, _scaleChop = 1, _base = -Math.PI / 2, _windKt = 10, _g4Scale = ChopScale(10);
        bool _init, _init2;
        double? _amp;

        public WaveModel(WaveSpectrum spectrum = WaveSpectrum.Jonswap, WaveMode mode = WaveMode.Calm, Func<double, double, double> depthAt = null)
        {
            Spectrum = spectrum;
            _js = spectrum == WaveSpectrum.Jonswap;
            _g4 = spectrum == WaveSpectrum.Gerstner4 || _js;
            for (int i = 0; i < NW; i++)
            {
                if (_js)
                {
                    var c = JONSWAP_SEA[i];
                    _w[i] = new W { lam = c.lam, k = c.k, om = c.om, off = 0, ph = c.ph, dx = c.dx, dz = c.dz, js = i, isFixed = true, pf = PhysResponse(c.lam) };
                }
                else if (i >= COMP.Length)
                {
                    _w[i] = new W { lam = 1, k = 2 * Math.PI, om = Math.Sqrt(G * 2 * Math.PI), dx = 1, dz = 0, isFixed = true, empty = true, pf = 1 };
                }
                else if (_g4 && i < WAVES.Length)
                {
                    var g = WAVES[i]; double k = 2 * Math.PI / g[0], n = SimMath.OrElse(SimMath.Hypot(g[3], g[4]), 1);
                    _w[i] = new W { lam = g[0], k = k, om = Math.Sqrt(G * k), dx = g[3] / n, dz = g[4] / n, g4 = i, isFixed = true, pf = PhysResponse(g[0]) };
                }
                else
                {
                    double lam = COMP[i][0], k = 2 * Math.PI / lam;
                    _w[i] = new W { lam = lam, k = k, om = Math.Sqrt(G * k), off = COMP[i][1] * D2R, ph = COMP[i][2], dx = 1, dz = 0, pf = _g4 ? PhysResponse(lam) : 1 };
                }
            }
            _depthFn = depthAt;
            _mode = mode;
            _mix = mode == WaveMode.Chop ? 1 : 0;
            Rebuild();
        }

        public bool PhysicsSync => _g4;
        public WaveMode Mode => _mode;
        public double Mix => _mix;
        public double Base => _base;
        public int ActiveCount => _active.Count;

        void Rebuild()
        {
            double m = _mix;
            _active.Clear();
            double kh = 0;
            if (_js)
            {
                double g = _g4Scale * (1 + (SEA.ChopGain - 1) * m);
                foreach (var w in _w)
                {
                    double ja = JONSWAP_SEA[w.js].a;
                    w.a = ja * g; w.ha = SEA.Choppiness * ja * g; kh += w.k * w.ha;
                    if (w.a > 1e-5) _active.Add(w);
                }
                if (kh > SEA.MaxKH) { double f = SEA.MaxKH / kh; foreach (var w in _active) w.ha *= f; }
                return;
            }
            for (int i = 0; i < NW; i++)
            {
                var w = _w[i];
                if (w.empty) continue;
                if (w.isFixed)
                {
                    var g = WAVES[w.g4];
                    w.a = g[2] * _g4Scale; w.ha = g[1] / w.k * _g4Scale; kh += w.k * w.ha;
                    if (w.a > 1e-5) _active.Add(w);
                    continue;
                }
                var c = COMP[i];
                if (_g4 && c[0] > 5.5) { w.a = 0; w.ha = 0; continue; }
                w.a = _g4 ? c[4] * m * _scaleChop * 0.4 : c[3] * (1 - m) * _scaleCalm + c[4] * m * _scaleChop;
                double ang = _base + w.off;
                w.dx = Math.Cos(ang); w.dz = Math.Sin(ang);
                w.ha = Math.Min((1.0 + 0.3 * m) * w.a, 0.09 / w.k);
                if (w.a > 1e-5) _active.Add(w);
                if (_g4) kh += w.k * w.ha;
            }
            if (_g4 && kh > 0.85) { double f = 0.85 / kh; foreach (var w in _active) w.ha *= f; }
        }

        /// <summary>dt s, tws m/s, travel = world angle (atan2(z, x)) the wind blows TOWARD (the web build: −π/2).</summary>
        public void Update(double dt, double tws, double travel)
        {
            double target = _mode == WaveMode.Chop ? 1 : 0;
            double am = _amp ?? 1;
            double sc = am * 0.6 * Clamp(Math.Pow(tws / REF_CALM, 1.5), 0.15, 2.0);
            double sh = am * Clamp(Math.Pow(tws / REF_CHOP, 1.6), 0.55, 1.45);
            if (!_init) { _scaleCalm = sc; _scaleChop = sh; _base = travel; _init = true; }
            double k = 1 - Math.Exp(-dt / 2.5);
            _scaleCalm += (sc - _scaleCalm) * k;
            _scaleChop += (sh - _scaleChop) * k;
            _mix += (target - _mix) * (1 - Math.Exp(-dt / 3.0));
            if (Math.Abs(_mix - target) < 1e-3) _mix = target;
            double d = travel - _base; d = Math.Atan2(Math.Sin(d), Math.Cos(d));
            _base += d * (1 - Math.Exp(-dt / 6));
            _windKt = tws / KT;
            double g4t = am * ChopScale(_windKt);
            _g4Scale = _init2 ? _g4Scale + (g4t - _g4Scale) * k : g4t; _init2 = true;
            Rebuild();
        }
        public void Update(double dt) => Update(dt, 14 * KT, -Math.PI / 2);

        public void SetMode(WaveMode mode) { _mode = mode; }
        public void SetAmpScale(double m) { _amp = Clamp(double.IsNaN(m) ? 0 : m, 0, 4); }
        public void SetDepthFn(Func<double, double, double> fn) { _depthFn = fn; }

        /// <summary>Gerstner displacement of the undisplaced point (px, pz).</summary>
        public void Disp(double px, double pz, double t, bool phys, out double ox, out double oy, out double oz)
        {
            double dx = 0, dy = 0, dz = 0;
            for (int i = 0; i < _active.Count; i++)
            {
                var w = _active[i]; double f = phys ? w.pf : 1;
                double th = w.k * (w.dx * px + w.dz * pz) - w.om * t + w.ph;
                double s = Math.Sin(th), c = Math.Cos(th);
                dx -= w.ha * f * w.dx * s; dz -= w.ha * f * w.dz * s; dy += w.a * f * c;
            }
            ox = dx; oy = dy; oz = dz;
        }

        double FadeAt(double x, double z)
        {
            if (_depthFn == null) return 1;
            double d = _depthFn(x, z);
            return !double.IsNaN(d) && !double.IsInfinity(d) ? DepthFadeOf(d) : 1;
        }

        /// <summary>Surface height at world (x, z): the horizontal displacement inverted by 3 fixed-point steps. phys: the boat's filtered view.</summary>
        public double HeightAt(double x, double z, double t, bool phys = false)
        {
            if (_active.Count == 0) return 0;
            double f = FadeAt(x, z); if (f <= 0) return 0;
            double px = x, pz = z, ox, oy, oz;
            for (int i = 0; i < 3; i++) { Disp(px, pz, t, phys, out ox, out oy, out oz); px = x - ox * f; pz = z - oz * f; }
            Disp(px, pz, t, phys, out ox, out oy, out oz);
            return oy * f;
        }

        /// <summary>Water particle velocity at world (x, y, z): linear theory, decaying as e^{k·y} below the mean level.</summary>
        public void VelocityAt(double x, double y, double z, double t, bool phys, out double vx, out double vy, out double vz)
        {
            double ax = 0, ay = 0, az = 0;
            double f = FadeAt(x, z), yy = Math.Min(0, y);
            for (int i = 0; i < _active.Count; i++)
            {
                var w = _active[i];
                double th = w.k * (w.dx * x + w.dz * z) - w.om * t + w.ph;
                double e = w.a * (phys ? w.pf : 1) * w.om * Math.Exp(w.k * yy);
                double c = Math.Cos(th), s = Math.Sin(th);
                ax += e * c * w.dx; az += e * c * w.dz; ay += e * s;
            }
            vx = ax * f; vy = ay * f; vz = az * f;
        }

        public void Sample(double x, double z, double t, out double height, out V3 normal, out V3 orbitalVelocity)
        {
            double h = HeightAt(x, z, t); const double e = 0.1;
            double gx = (HeightAt(x + e, z, t) - HeightAt(x - e, z, t)) / (2 * e), gz = (HeightAt(x, z + e, t) - HeightAt(x, z - e, t)) / (2 * e);
            double il = 1 / SimMath.Hypot(gx, 1, gz);
            normal = new V3(-gx * il, il, -gz * il);
            VelocityAt(x, h, z, t, false, out double vx, out double vy, out double vz);
            orbitalVelocity = new V3(vx, vy, vz);
            height = h;
        }

        public double Crest() { double c = 0; foreach (var w in _active) c += w.a; return c; }
        public double Hs() { double s = 0; foreach (var w in _active) s += w.a * w.a; return 4 * Math.Sqrt(s / 2); }

        /// <summary>Shader uniforms per slot: A = (dir.x, dir.z, k, ω), B = (amp, horizontal amp, phase, wavelength). Arrays of length NW.</summary>
        public void FillUniforms(double[] ax, double[] az, double[] ak, double[] aom, double[] ba, double[] bha, double[] bph, double[] blam)
        {
            for (int i = 0; i < NW; i++)
            {
                var w = _w[i];
                ax[i] = w.dx; az[i] = w.dz; ak[i] = w.k; aom[i] = w.om;
                ba[i] = w.a; bha[i] = w.ha; bph[i] = w.ph; blam[i] = w.lam;
            }
        }

        /// <summary>The boat's spatial filter follows its length (PHYS_L ≈ 0.6 × LOA); FoilSim calls this per class.</summary>
        public void SetPhysLength(double L)
        {
            if (!_g4 || !(L > 0)) return;
            foreach (var w in _w) if (!w.empty) w.pf = 1 / (1 + (L / w.lam) * (L / w.lam));
        }
    }
}
