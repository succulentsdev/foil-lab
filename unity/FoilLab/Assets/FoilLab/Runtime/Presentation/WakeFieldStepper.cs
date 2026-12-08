// WakeFieldStepper.cs — the CPU half of wakefield.js's step(): the world-anchored window that follows the boat in whole
// texels, the fixed 90 Hz substeps, and the sources stamped along their path between frames. Plain C# (no UnityEngine),
// web frame, no allocation per frame once every source id has been seen. WakeFieldView turns each substep into a blit.
using System;
using System.Collections.Generic;

namespace FoilLab
{
    /// <summary>One wake source (env.js wakeSrc): world metres (web frame), push in m/s² downward at the centre, foam and
    /// bubble deposit per second, oscillating share of the push. Id keys the path matching; Phase is wakefield.js
    /// phaseOf(id) (WaterUniformDriver hashes the web build's id string).</summary>
    public struct WakeSource
    {
        public int Id;
        public double Phase, X, Z, R, Push, Foam, Bub, Osc;
    }

    public sealed class WakeFieldStepper
    {
        public const int MaxSources = 24;     // wakefield.js WAKE_MAX_SRC
        public const int MaxSubsteps = 4;     // acc is capped at 4 DT
        public const double HZ = 90, DT = 1 / HZ;

        public readonly int N;                // texels per side
        public readonly double W, Dx;         // window size (m), texel size (m)
        public readonly double C2, Damp = 0.0035, Nu = 0.03, Spring = 0.0008, FoamK, BubK, Steep = 0.3;

        // per substep of the last Step (globals for WakeSim.shader)
        public int Substeps, SourceCount;
        public readonly float[] SrcA = new float[MaxSubsteps * MaxSources * 4], SrcB = new float[MaxSubsteps * MaxSources * 4];
        public readonly float[] ShiftX = new float[MaxSubsteps], ShiftY = new float[MaxSubsteps], Time = new float[MaxSubsteps];
        /// <summary>Both targets must be cleared to zero before the substeps run (set by Clear, reset by the view).</summary>
        public bool ClearPending;
        // published (wakefield.js publish): world xz of uv (0, 0), m
        public double OriginX, OriginZ;
        public bool Published;

        long _ox, _oz;
        bool _haveOrigin, _cleared;
        double _acc, _simT;
        int _srcGen = 1;
        sealed class Prev { public double x, z; public int gen; }
        readonly Dictionary<int, Prev> _prev = new Dictionary<int, Prev>(512);
        readonly List<int> _stale = new List<int>(512);

        /// <summary>wakefield.js sizes: desktop 1024 texels over 64 m, small screens / ≤ 4 cores 512 over 48 m.</summary>
        public WakeFieldStepper(bool small, double waveSpeed = 2.0, double foamLife = 3.2)
        {
            N = small ? 512 : 1024;
            W = small ? 48 : 64;
            Dx = W / N;
            C2 = Math.Pow(waveSpeed * DT / Dx, 2);
            FoamK = Math.Exp(-DT / foamLife);
            BubK = Math.Exp(-DT / 3.5);
        }

        public void Clear() { ClearPending = true; _haveOrigin = false; _acc = 0; _prev.Clear(); _cleared = true; }

        static long JsRound(double v) => (long)Math.Floor(v + 0.5);   // Math.round

        /// <summary>wakefield.js step(dt, centreX, centreZ, sources): fills the substep tables (Substeps may be 0).</summary>
        public void Step(double dt, double cx, double cz, WakeSource[] sources, int count)
        {
            if (!_cleared) Clear();
            long tox = JsRound((cx - W / 2) / Dx), toz = JsRound((cz - W / 2) / Dx);
            if (!_haveOrigin) { _ox = tox; _oz = toz; _haveOrigin = true; }
            long shx = tox - _ox, shz = toz - _oz;
            if (Math.Abs(shx) > N / 2 || Math.Abs(shz) > N / 2) { Clear(); _ox = tox; _oz = toz; _haveOrigin = true; shx = shz = 0; }
            _ox = tox; _oz = toz;
            _acc = Math.Min(_acc + Math.Max(dt, 0), 4 * DT);
            int nSteps = (int)Math.Floor(_acc / DT);
            _acc -= nSteps * DT;
            if (nSteps == 0 && (shx != 0 || shz != 0)) nSteps = 1;     // the window must still move
            Substeps = nSteps;
            if (nSteps == 0) { Publish(); return; }

            int n = Math.Min(count, MaxSources);
            SourceCount = n;
            for (int k = 0; k < nSteps; k++)
            {
                double f = (double)(k + 1) / nSteps;
                for (int i = 0; i < n; i++)
                {
                    var s = sources[i];
                    bool p = _prev.TryGetValue(s.Id, out var q) && q.gen == _srcGen;
                    double x = p ? q.x + (s.X - q.x) * f : s.X, z = p ? q.z + (s.Z - q.z) * f : s.Z;
                    int b = (k * MaxSources + i) * 4;
                    SrcA[b] = (float)(x / Dx - _ox); SrcA[b + 1] = (float)(z / Dx - _oz);
                    SrcA[b + 2] = (float)Math.Max(s.R / Dx, 1.2); SrcA[b + 3] = (float)(s.Push * DT * DT);
                    SrcB[b] = (float)s.Foam; SrcB[b + 1] = (float)s.Bub; SrcB[b + 2] = (float)s.Osc; SrcB[b + 3] = (float)s.Phase;
                }
                _simT += DT;
                Time[k] = (float)_simT;
                ShiftX[k] = k == 0 ? shx : 0; ShiftY[k] = k == 0 ? shz : 0;
            }
            _srcGen++;
            for (int i = 0; i < n; i++)
            {
                var s = sources[i];
                if (!_prev.TryGetValue(s.Id, out var e)) { e = new Prev(); _prev[s.Id] = e; }
                e.x = s.X; e.z = s.Z; e.gen = _srcGen;
            }
            if (_prev.Count > 256)
            {
                _stale.Clear();
                foreach (var kv in _prev) if (_srcGen - kv.Value.gen > 600) _stale.Add(kv.Key);
                foreach (var id in _stale) _prev.Remove(id);
            }
            Publish();
        }

        void Publish() { OriginX = _ox * Dx; OriginZ = _oz * Dx; Published = true; }

        /// <summary>wakefield.js phaseOf(id): a stable phase from the id string, (h % 628) / 100.</summary>
        public static double PhaseOf(ReadOnlySpan<char> id)
        {
            int h = 7;
            for (int k = 0; k < id.Length; k++) h = (h * 31 + id[k]) % 9973;
            return (h % 628) / 100.0;
        }
    }
}
