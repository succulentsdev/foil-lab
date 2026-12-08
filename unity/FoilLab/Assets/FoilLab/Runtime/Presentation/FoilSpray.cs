// FoilSpray.cs — the CPU half of wake.js createFoilSpray: a ring buffer of ballistic droplets emitted at the
// surface-piercing struts above ~10 kt and in ventilation bursts (the GPU flies them: FineSpray.shader). Plain C#,
// web frame, Float32 storage as wake.js, randoms drawn in wake.js's order from an injected source, so a trace with
// the same generator matches emission for emission (FoilSprayParityTests). No allocation per frame once every
// source key has its accumulator.
using System;
using System.Collections.Generic;
using FoilLab.Sim;

namespace FoilLab
{
    public sealed class FoilSpray
    {
        const double KT = 0.514444;
        public readonly int Max;
        public readonly float[] Pos, Vel, Prm;   // xyz, xyz, (birth t, life, size m, brightness)
        /// <summary>Dirty range since the last upload ([DirtyLo, DirtyHi], DirtyHi &lt; 0: nothing).</summary>
        public int DirtyLo = int.MaxValue, DirtyHi = -1;
        public int Emitted, Live;
        public bool Visible = true;

        readonly bool _small;
        readonly double _sprayRate;
        readonly IRandom _rand;
        int _head;
        sealed class Acc { public double v; }
        readonly Dictionary<int, Acc> _acc = new Dictionary<int, Acc>(64);

        // this frame (Begin)
        double _dt, _t, _fast, _flight, _rateMax;
        int _cap;
        bool _emit;
        V3 _fwd, _stb, _vel;

        public FoilSpray(bool small, IRandom rand, double sprayRate)
        {
            _small = small; _rand = rand; _sprayRate = sprayRate;
            Max = small ? 900 : 2400;
            Pos = new float[Max * 3]; Vel = new float[Max * 3]; Prm = new float[Max * 4];
            for (int i = 0; i < Max; i++) { Prm[i * 4] = -1e6f; Prm[i * 4 + 1] = 1; }
        }

        static double Clamp(double x, double a, double b) => x < a ? a : x > b ? b : x;
        static double Smooth(double a, double b, double x) { double t = Clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

        void Emit(double px, double py, double pz, double vx, double vy, double vz, double t, double life, double size, double bright)
        {
            int i = _head; _head = (i + 1) % Max;
            Pos[i * 3] = (float)px; Pos[i * 3 + 1] = (float)py; Pos[i * 3 + 2] = (float)pz;
            Vel[i * 3] = (float)vx; Vel[i * 3 + 1] = (float)vy; Vel[i * 3 + 2] = (float)vz;
            Prm[i * 4] = (float)t; Prm[i * 4 + 1] = (float)life; Prm[i * 4 + 2] = (float)size; Prm[i * 4 + 3] = (float)bright;
            if (i < DirtyLo) DirtyLo = i;
            if (i > DirtyHi) DirtyHi = i;
            Emitted++;
        }

        int Count(int key, double rate, double dt, int cap)
        {
            if (!_acc.TryGetValue(key, out var e)) { e = new Acc(); _acc[key] = e; }
            double a = e.v + rate * dt;
            double n = Math.Floor(a);
            e.v = a - n;
            return (int)Math.Min(n, cap);
        }

        /// <summary>wake.js update(dt, t, ctx), part 1: the frame's context (fwd / stb horizontal, vel the boat's).</summary>
        public void Begin(double dt, double t, double speed, double flight, bool under, V3 fwd, V3 stb, V3 vel)
        {
            _dt = dt; _t = t;
            _fast = Smooth(10 * KT, 24 * KT, speed);
            _flight = Clamp(flight, 0, 1);
            _cap = Math.Max(4, Max / 6);
            _rateMax = (_small ? 150 : 400) * _sprayRate;
            _emit = !under;
            _fwd = fwd; _stb = stb; _vel = vel;
            Visible = !under;
        }

        /// <summary>Part 2, once per piercing in env.js's order: pos on the surface, strength s, rudder, vent flash.</summary>
        public void Pierce(int key, V3 pos, double s, bool rud, double vf)
        {
            if (!_emit) return;
            double rate = _rateMax * s * (_fast * (rud ? 0.35 : 1) * (0.35 + 0.65 * _flight) + vf * 1.6);
            int n = Count(key, rate, _dt, _cap);
            for (int k = 0; k < n; k++)
            {
                double sgn = _rand.Next() < 0.5 ? -1 : 1;
                double kick = _fast + vf;
                double lat = sgn * (0.3 + (1.2 + 1.8 * vf) * kick * _rand.Next());
                double up = 0.8 + (1.6 + 2.6 * vf) * kick * (0.35 + 0.65 * _rand.Next());
                double keep = 0.62 + 0.3 * _rand.Next();
                bool mist = _rand.Next() < 0.12;
                // arguments in JS evaluation order (each rand() call in turn)
                double px = pos.x - _fwd.x * 0.03 + (_rand.Next() - 0.5) * 0.05;
                double py = Math.Max(pos.y, -0.02) + 0.02;
                double pz = pos.z - _fwd.z * 0.03 + (_rand.Next() - 0.5) * 0.05;
                double vx = _stb.x * lat + _vel.x * keep + (_rand.Next() - 0.5) * 0.25;
                double vz = _stb.z * lat + _vel.z * keep + (_rand.Next() - 0.5) * 0.25;
                double life = mist ? 0.8 + 0.7 * _rand.Next() : 0.35 + 0.7 * _rand.Next();
                double size = mist ? 0.02 + 0.03 * _rand.Next() : 0.004 + 0.008 * _rand.Next();
                double bright = mist ? 0.55 : 0.9 + 0.2 * _rand.Next();
                Emit(px, py, pz, vx, up, vz, _t, life, size, bright);
            }
        }

        /// <summary>Part 3: the live count (the view uploads [DirtyLo, DirtyHi] and resets it).</summary>
        public void End()
        {
            int live = 0;
            for (int i = 0; i < Max; i++) { double age = _t - Prm[i * 4]; if (age >= 0 && age <= Prm[i * 4 + 1]) live++; }
            Live = live;
        }

        public void Clear()
        {
            for (int i = 0; i < Max; i++) Prm[i * 4] = -1e6f;
            DirtyLo = 0; DirtyHi = Max - 1; _acc.Clear();
        }
    }
}
