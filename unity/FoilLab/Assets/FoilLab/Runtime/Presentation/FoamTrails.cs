// FoamTrails.cs — the CPU half of wake.js createFoamTrails: world-anchored foam trails per hull stern and piercing strut,
// a ring of dropped points each, rebuilt every frame into a ribbon (5 vertices across) that FoamTrails.shader draws.
// Plain C# (no UnityEngine), web frame. The web keeps points and the ribbon in Float32Arrays; the same values are
// stored as float at the same steps here, so the ribbon matches value for value (FoamTrailsParityTests).
// No allocation per frame once the trail pool has filled.
using System;
using System.Collections.Generic;

namespace FoilLab
{
    /// <summary>A source of uniform randoms in [0, 1) (Math.random in the web build).</summary>
    public interface IRandom { double Next(); }

    /// <summary>mulberry32: the generator the parity traces substitute for Math.random.</summary>
    public sealed class Mulberry32 : IRandom
    {
        uint _a;
        public Mulberry32(uint seed) { _a = seed; }
        public double Next()
        {
            _a += 0x6D2B79F5u;
            uint t = unchecked((_a ^ (_a >> 15)) * (1u | _a));
            t = unchecked((t + (t ^ (t >> 7)) * (61u | t)) ^ t);
            return (t ^ (t >> 14)) / 4294967296.0;
        }
    }

    public sealed class FoamTrails
    {
        public const int Across = 5;                 // vertices across a ribbon
        public readonly int MaxTrails, P, NV, NI;
        public readonly double LifeMax;

        // the ribbon (web frame): position xyz, aA (across u, along m, half width m, seed), aB (age, life, strength, kind)
        public readonly float[] Pos, A, B;
        public readonly int[] Idx;
        public int Vertices, Indices, TrailCount, Points;

        sealed class Kind
        {
            public int id; public double w0, spread, life, wMax;
        }
        readonly Kind _hull, _strut;
        readonly double _kelvin;
        readonly IRandom _rand;

        sealed class Trail
        {
            public float[] x, z, dx, dz, t, life, a, s, v;
            public byte[] brk;
            public double cx, cz, cdx = 1, cdz, ca, clife = 10, cs, cv;   // cur
            public Kind K;
            public int key, head, count;
            public double lastDrop, lastSeen, lastX, lastZ, seed, fadeT0, fadeDur;
            public bool has, active, pendingBreak;
        }
        readonly Dictionary<int, Trail> _map = new Dictionary<int, Trail>(32);
        readonly List<Trail> _order = new List<Trail>(32);       // Map iteration order: insertion
        readonly Stack<Trail> _pool = new Stack<Trail>(32);

        // scratch for one trail's ordered points (Float32Arrays in wake.js)
        readonly float[] _ox, _oz, _odx, _odz, _oage, _olife, _oa, _os, _ov;
        readonly byte[] _obrk;
        double _bT; int _vtx, _ix, _nTr, _nPts; bool _full;

        /// <summary>small: wake.js phone budget (6 trails × 112 points, life ≤ 16 s; else 10 × 224, ≤ 25 s).</summary>
        public FoamTrails(bool small, IRandom rand, double kelvin, double hullWMax, double strutWMax)
        {
            MaxTrails = small ? 6 : 10;
            P = small ? 112 : 224;
            LifeMax = small ? 16 : 25;
            NV = MaxTrails * (P + 1) * Across;
            NI = MaxTrails * P * (Across - 1) * 6;
            Pos = new float[NV * 3]; A = new float[NV * 4]; B = new float[NV * 4]; Idx = new int[NI];
            _hull = new Kind { id = 0, w0 = 0.30, spread = 0.12, life = 1.0, wMax = hullWMax };
            _strut = new Kind { id = 1, w0 = 0.05, spread = 0.06, life = 0.85, wMax = strutWMax };
            _kelvin = kelvin;
            _rand = rand;
            _ox = new float[P + 1]; _oz = new float[P + 1]; _odx = new float[P + 1]; _odz = new float[P + 1];
            _oage = new float[P + 1]; _olife = new float[P + 1]; _oa = new float[P + 1]; _os = new float[P + 1]; _ov = new float[P + 1];
            _obrk = new byte[P + 1];
        }

        static double Clamp(double x, double a, double b) => x < a ? a : x > b ? b : x;
        static double Smooth(double a, double b, double x) { double t = Clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
        static double Hypot(double x, double y) => Math.Sqrt(x * x + y * y);
        static double Or1(double v) => v == 0 || double.IsNaN(v) ? 1 : v;    // JS `v || 1`
        static double Or0(double v) => double.IsNaN(v) ? 0 : v;              // JS `v || 0`

        double HalfWidth(Kind K, double age, double v) => Math.Min(K.w0 + _kelvin * Math.Min(v, 9) * age + K.spread * Math.Pow(age, 0.7), K.wMax);

        Trail NewTrail(bool hull)
        {
            Trail tr;
            if (_pool.Count > 0) tr = _pool.Pop();
            else
                tr = new Trail
                {
                    x = new float[P], z = new float[P], dx = new float[P], dz = new float[P], t = new float[P],
                    life = new float[P], a = new float[P], s = new float[P], v = new float[P], brk = new byte[P],
                };
            tr.K = hull ? _hull : _strut; tr.head = 0; tr.count = 0; tr.lastDrop = -1e9; tr.lastSeen = -1e9;
            tr.lastX = 0; tr.lastZ = 0; tr.has = false; tr.active = false; tr.pendingBreak = false; tr.seed = _rand.Next();
            tr.fadeT0 = -1; tr.fadeDur = 1;
            tr.cs = 0;
            return tr;
        }

        /// <summary>wake.js feed(key, kind, x, z, dirX, dirZ, strength 0..1, speed m/s, t).</summary>
        public void Feed(int key, bool hull, double x, double z, double dirX, double dirZ, double a, double speed, double t)
        {
            if (!_map.TryGetValue(key, out var tr))
            {
                if (_map.Count >= MaxTrails) return;
                tr = NewTrail(hull); tr.key = key; _map[key] = tr; _order.Add(tr);
            }
            if (tr.fadeT0 >= 0) BakeFade(tr, t);
            double dl = Or1(Hypot(dirX, dirZ));
            dirX /= dl; dirZ /= dl;
            double life = Clamp((10 + 15 * Smooth(1.5, 9, speed)) * tr.K.life, 4, LifeMax);
            bool brk = false;
            if (tr.has)
            {
                double d = Hypot(x - tr.cx, z - tr.cz);
                double dtl = Math.Max(t - tr.lastSeen, 1.0 / 120);
                if (dtl > 0.5 || d > speed * dtl * 2.5 + 0.8) brk = true;
            }
            double sNow = tr.has && !brk ? tr.cs + Hypot(x - tr.cx, z - tr.cz) : tr.cs + 5;
            tr.lastSeen = t; tr.active = true; tr.has = true;
            tr.cx = x; tr.cz = z; tr.cdx = dirX; tr.cdz = dirZ; tr.ca = Clamp(a, 0, 1); tr.clife = life; tr.cs = sNow; tr.cv = Or0(speed);
            if (brk) tr.pendingBreak = true;
            double dropDist = Math.Max(0.5, speed * life / (P - 8));
            double moved = tr.count != 0 ? Hypot(x - tr.lastX, z - tr.lastZ) : 1e9;
            if (brk || moved >= dropDist || t - tr.lastDrop >= 0.35)
            {
                int i = tr.head;
                tr.x[i] = (float)x; tr.z[i] = (float)z; tr.dx[i] = (float)dirX; tr.dz[i] = (float)dirZ; tr.t[i] = (float)t; tr.life[i] = (float)life;
                tr.a[i] = (float)tr.ca; tr.s[i] = (float)sNow; tr.v[i] = (float)tr.cv; tr.brk[i] = (byte)(tr.pendingBreak || tr.count == 0 ? 1 : 0);
                tr.pendingBreak = false;
                tr.head = (i + 1) % P;
                tr.count = Math.Min(P, tr.count + 1);
                tr.lastDrop = t; tr.lastX = x; tr.lastZ = z;
            }
        }

        static double FadeOf(Trail tr, double t) => tr.fadeT0 >= 0 ? Clamp(1 - (t - tr.fadeT0) / tr.fadeDur, 0, 1) : 1;

        void BakeFade(Trail tr, double t)
        {
            double k = FadeOf(tr, t);
            for (int j = 0; j < tr.count; j++) { int i = (tr.head - tr.count + j + P) % P; tr.a[i] = (float)(tr.a[i] * k); }
            tr.fadeT0 = -1;
        }

        /// <summary>wake.js release(key, t, dur): fade an unfed trail out over dur seconds.</summary>
        public void Release(int key, double t, double dur = 1)
        {
            if (!_map.TryGetValue(key, out var tr) || tr.fadeT0 >= 0) return;
            tr.fadeT0 = t; tr.fadeDur = Math.Max(dur, 0.05);
        }

        /// <summary>wake.js build(t): rebuild the ribbon (once per frame, after all feeds).</summary>
        public void Build(double t)
        {
            _bT = t; _vtx = 0; _ix = 0; _nTr = 0; _nPts = 0; _full = false;
            for (int k = 0; k < _order.Count;)
            {
                var tr = _order[k];
                if (BuildTrail(tr)) k++;
                else { _map.Remove(tr.key); _order.RemoveAt(k); _pool.Push(tr); }
            }
            Vertices = _vtx; Indices = _ix; TrailCount = _nTr; Points = _nPts;
        }

        // false: the trail is gone (deleted and pooled by the caller)
        bool BuildTrail(Trail tr)
        {
            double t = _bT;
            while (tr.count > 0)
            {
                int o = (tr.head - tr.count + P) % P;
                if (t - tr.t[o] > tr.life[o] || t < tr.t[o] - 1e-3) tr.count--; else break;
            }
            bool live = tr.active || t - tr.lastSeen < 0.05;
            double fk = FadeOf(tr, t);
            if (!live && (tr.count == 0 || fk <= 0)) return false;
            int n = 0;
            for (int j = 0; j < tr.count; j++)
            {
                int i = (tr.head - tr.count + j + P) % P;
                _ox[n] = tr.x[i]; _oz[n] = tr.z[i]; _odx[n] = tr.dx[i]; _odz[n] = tr.dz[i]; _oage[n] = (float)Math.Max(t - tr.t[i], 0);
                _olife[n] = tr.life[i]; _oa[n] = (float)(tr.a[i] * fk); _os[n] = tr.s[i]; _ov[n] = tr.v[i]; _obrk[n] = j == 0 ? (byte)1 : tr.brk[i];
                n++;
            }
            if (live)
            {
                int lastI = n - 1;
                if (n == 0 || Hypot(tr.cx - _ox[lastI], tr.cz - _oz[lastI]) > 0.02)
                {
                    _ox[n] = (float)tr.cx; _oz[n] = (float)tr.cz; _odx[n] = (float)tr.cdx; _odz[n] = (float)tr.cdz; _oage[n] = 0;
                    _olife[n] = (float)tr.clife; _oa[n] = (float)tr.ca; _os[n] = (float)tr.cs; _ov[n] = (float)tr.cv;
                    _obrk[n] = (byte)(n == 0 || tr.pendingBreak ? 1 : 0);
                    n++;
                }
            }
            tr.active = false;
            if (n < 2 || _full) return true;
            if (_vtx + n * Across > NV) { _full = true; return true; }
            _nTr++; _nPts += n;
            var K = tr.K;
            for (int j = 0; j < n; j++)
            {
                double tx = _odx[j], tz = _odz[j];
                int pj = j > 0 && _obrk[j] == 0 ? j - 1 : j, nj = j + 1 < n && _obrk[j + 1] == 0 ? j + 1 : j;
                if (nj != pj)
                {
                    double ddx = (double)_ox[nj] - _ox[pj], ddz = (double)_oz[nj] - _oz[pj];
                    double L = Hypot(ddx, ddz);
                    if (L > 1e-3) { tx = ddx / L; tz = ddz / L; }
                }
                double cxs = -tz, czs = tx;
                double age = _oage[j];
                double hw = HalfWidth(K, age, _ov[j]);
                for (int q = 0; q < Across; q++)
                {
                    double uu = -1 + (2.0 * q) / (Across - 1);
                    int v = _vtx + q;
                    Pos[v * 3] = (float)(_ox[j] + cxs * uu * hw); Pos[v * 3 + 1] = 0; Pos[v * 3 + 2] = (float)(_oz[j] + czs * uu * hw);
                    A[v * 4] = (float)uu; A[v * 4 + 1] = _os[j]; A[v * 4 + 2] = (float)hw; A[v * 4 + 3] = (float)tr.seed;
                    B[v * 4] = (float)age; B[v * 4 + 1] = _olife[j]; B[v * 4 + 2] = _oa[j]; B[v * 4 + 3] = K.id;
                }
                if (j > 0 && _obrk[j] == 0 && (_oa[j] > 0.002 || _oa[j - 1] > 0.002))
                {
                    int b0 = _vtx - Across, b1 = _vtx;
                    for (int q = 0; q < Across - 1; q++)
                    {
                        Idx[_ix++] = b0 + q; Idx[_ix++] = b1 + q; Idx[_ix++] = b0 + q + 1;
                        Idx[_ix++] = b0 + q + 1; Idx[_ix++] = b1 + q; Idx[_ix++] = b1 + q + 1;
                    }
                }
                _vtx += Across;
            }
            return true;
        }

        public void Clear()
        {
            foreach (var tr in _order) _pool.Push(tr);
            _map.Clear(); _order.Clear();
            Vertices = Indices = TrailCount = Points = 0;
        }
    }
}
