// WindField.cs — physics.js makeWindField: deterministic gust cells drifting downwind plus slow shifts.
// The true wind blows from world +z toward −z. Puffs are four long-crested travelling waves (70–220 m) carried downwind at
// 0.85 × TWS; shifts swing the direction slowly (periods 35–95 s). The PRNG is ported bit-exactly (32-bit unsigned
// arithmetic wraps the same way as JS Math.imul / >>> 0), so the same seed gives the same wind as the web build.
using System;

namespace FoilLab.Sim
{
    public sealed class WindField
    {
        struct Comp { public double kx, kz, ph, w; }

        readonly Comp[] _g = new Comp[4];
        readonly Comp _sp;
        readonly double _wSum, _T1, _T2, _p1, _p2;
        uint _a;

        public WindField(uint seed = 1)
        {
            _a = seed != 0 ? seed : 1u;
            _g[0] = MakeComp(70, 140); _g[1] = MakeComp(90, 180); _g[2] = MakeComp(120, 220); _g[3] = MakeComp(70, 220);
            _sp = MakeComp(250, 400);
            _wSum = 0; for (int i = 0; i < 4; i++) _wSum += _g[i].w;
            _T1 = 35 + 30 * Rnd(); _T2 = 60 + 35 * Rnd(); _p1 = Rnd() * 6.283; _p2 = Rnd() * 6.283;
        }

        /// <summary>JS seeds are numbers: (seed >>> 0) || 1.</summary>
        public static uint SeedFrom(double seed)
        {
            if (double.IsNaN(seed) || double.IsInfinity(seed)) return 1;
            double t = Math.Truncate(seed);
            double m = t - 4294967296.0 * Math.Floor(t / 4294967296.0);   // ToUint32
            uint u = (uint)m;
            return u != 0 ? u : 1u;
        }

        double Rnd()
        {
            unchecked
            {
                _a = _a + 0x6D2B79F5u;
                uint t = _a;
                t = (t ^ (t >> 15)) * (t | 1u);
                t ^= t + (t ^ (t >> 7)) * (t | 61u);
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }

        Comp MakeComp(double lo, double hi)
        {
            // evaluation order as in JS: L, d, (k), ph, w
            double L = lo + (hi - lo) * Rnd(), d = Rnd() * Math.PI * 2, k = (2 * Math.PI) / L;
            double ph = Rnd() * Math.PI * 2, w = 0.5 + Rnd();
            return new Comp { kx = k * Math.Cos(d), kz = k * Math.Sin(d), ph = ph, w = w };
        }

        /// <summary>x, z: world metres; t: s; twsMs: mean TWS (m/s). n: −0.6..1 (puff &gt; 0); shift: −1..1 (+ veers clockwise).</summary>
        public void Sample(double x, double z, double t, double twsMs, out double n, out double shift)
        {
            double zz = z + 0.85 * twsMs * t;   // the pattern rides downwind (toward −z)
            n = 0;
            for (int i = 0; i < 4; i++) n += _g[i].w * Math.Sin(_g[i].kx * x + _g[i].kz * zz + _g[i].ph);
            n = (n / _wSum) * 1.25; n = Math.Max(-1, Math.Min(1, n)); if (n < 0) n *= 0.6;
            shift = 0.6 * Math.Sin((2 * Math.PI * t) / _T1 + _p1) + 0.25 * Math.Sin((2 * Math.PI * t) / _T2 + _p2) + 0.15 * Math.Sin(_sp.kx * x + _sp.kz * zz + _sp.ph);
        }
    }
}
