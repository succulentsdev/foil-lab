// WaterUniformDriver.cs — the per-frame part of env.js update() that feeds the water and sky shaders, in plain C#
// (no UnityEngine), in the web build's right-handed frame. EnvironmentView pushes the results to the materials.
// Ported: clock, wind and ripple clock, Gerstner and micro-wave tables, glint roughness, noise and detail amplitudes,
// whitecaps, the camera-under-water switch, grid snapping, the boat clear zone and the foam contacts (piercings, hull
// contacts, ventilation flashes) or, with the GPU wake field on (WakeOn), the field's sources instead (env.js: the
// shader contacts go quiet and the field draws that foam). Not here yet: spray, foam trails, collars, the dark patch,
// nav and shore lights (their own systems).
using System;
using System.Collections.Generic;
using FoilLab.Sim;

namespace FoilLab
{
    public sealed class WaterUniformDriver
    {
        public const int NW = WaveModel.NW, NC = 10, NM = 12;
        const double G = 9.81, KT = SimMath.KT, D2R = Math.PI / 180;

        /// <summary>env.js GRID_*: 'high' 383² vertices with 0.25 m spacing near the camera; 'low' (phones) 181².</summary>
        public readonly bool Low;
        public double GridH0 => Low ? 0.18 : 0.25;

        // uniform values (web frame), refreshed by Update
        public readonly float[] WaveA = new float[NW * 4], WaveB = new float[NW * 4];
        public readonly float[] MicroA = new float[NM * 4], MicroB = new float[NM * 4];
        public readonly float[] Contacts = new float[NC * 4];
        public double Time, WindKt = 14, RippleTime, WindDirX = 1, WindDirZ, Crest = 0.12, BaseVar = 0.0126, NoiseAmp = 1, NoiseVar = 0.011;
        public double DetailAmpX = 0.045, DetailAmpY = 0.04, Whitecap, GridOffX, GridOffZ, BoatPosX, BoatPosZ, BoatFwdX = 1, BoatFwdZ;
        public bool CamUnder;
        /// <summary>This frame's step (sim clock, clamped to 0.1 s), as env.update uses it.</summary>
        public double Dt;
        public int ContactCount;

        /// <summary>env.js useField (wake.supported): build wake-field sources and leave the shader contacts empty.</summary>
        public bool WakeOn;
        /// <summary>Window size of the wake field, m (wake.W): the window centre sits W/4 behind the boat.</summary>
        public double WakeW = 64;
        public readonly WakeSource[] WakeSources = new WakeSource[32];   // env.js wakeSrcPool
        public int WakeCount;
        public double WakeCentreX, WakeCentreZ;

        /// <summary>wake.js foam trails and fine spray, fed here in env.js's order when set (FoamTrailsView /
        /// FineSprayView own and draw them).</summary>
        public FoamTrails Foam;
        public FoilSpray Spray;
        /// <summary>uDrift of the trails: the foam drifts with the wind (env.js: trueDir × 0.015 × tws), web xz.</summary>
        public double FoamDriftX, FoamDriftZ;
        /// <summary>Set for the frame in which the sim clock went back (env.js drops the wake field, trails and spray).</summary>
        public bool Reset;
        readonly double[] _hullDry = new double[2];

        // env st
        double? _lastT;
        double _rippleT, _waveScale = 1;
        bool _waveScaleInit;
        readonly bool[] _ventPrev = new bool[2];
        readonly double[] _ventFlash = new double[2];

        struct Micro { public double lam, k, om, spread, ph; }
        readonly Micro[] _micro = new Micro[NM];
        static readonly double[] SPREAD = { 0, 38, -31, 64, -57, 14, -22, 49, -71, 27, -44, 8 };

        /// <summary>LOOK.waterChop.detailGain (look.js): 1 unless the look says otherwise.</summary>
        public double DetailGain = 1;

        public WaterUniformDriver(bool low = false)
        {
            Low = low;
            for (int i = 0; i < NM; i++)
            {
                double lam = 1.6 * Math.Pow(0.09 / 1.6, (double)i / (NM - 1)), k = 2 * Math.PI / lam;
                _micro[i] = new Micro { lam = lam, k = k, om = Math.Sqrt(G * k + 0.074 / 1000 * k * k * k), spread = SPREAD[i] * D2R, ph = (i * 2.399) % 6.283 };
            }
            for (int i = 0; i < NC; i++) SetContact(i, 0, 0, 1, 0);
            ApplyMicro(1, 0);   // env.js: applyMicro(1) runs at creation, while st.waveBase is still 0
        }

        /// <summary>env.js applyMicro: short wind waves for the fragment shader, steeper for the short ones, scaled by the wind.</summary>
        public void ApplyMicro(double windScale, double waveBase)
        {
            for (int i = 0; i < NM; i++)
            {
                var m = _micro[i];
                double ang = waveBase + m.spread;
                double ak = (0.035 + 0.05 * Math.Pow((double)i / (NM - 1), 0.7)) * SimMath.Clamp(Math.Sqrt(windScale), 0.35, 1.5);
                MicroA[i * 4] = (float)Math.Cos(ang); MicroA[i * 4 + 1] = (float)Math.Sin(ang); MicroA[i * 4 + 2] = (float)m.k; MicroA[i * 4 + 3] = (float)m.om;
                MicroB[i * 4] = (float)(Low ? (i % 2 != 0 ? 0 : ak * Math.Sqrt(2)) : ak); MicroB[i * 4 + 1] = (float)m.ph; MicroB[i * 4 + 2] = (float)m.lam; MicroB[i * 4 + 3] = 0;
            }
        }

        void SetContact(int i, double x, double z, double r, double k)
        {
            Contacts[i * 4] = (float)x; Contacts[i * 4 + 1] = (float)z; Contacts[i * 4 + 2] = (float)r; Contacts[i * 4 + 3] = (float)k;
        }

        static double Smooth(double a, double b, double x) { double t = SimMath.Clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

        // boat attitude as app.js builds it: euler (roll, heading, pitch) order 'YZX' -> R = Ry(ψ)·Rz(θ)·Rx(φ)
        static V3 Rotate(V3 v, double roll, double heading, double pitch)
        {
            double c = Math.Cos(roll), s = Math.Sin(roll);
            var a = new V3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
            c = Math.Cos(pitch); s = Math.Sin(pitch);
            var b = new V3(a.x * c - a.y * s, a.x * s + a.y * c, a.z);
            c = Math.Cos(heading); s = Math.Sin(heading);
            return new V3(b.x * c + b.z * s, b.y, -b.x * s + b.z * c);
        }
        static V3 RotateInv(V3 v, double roll, double heading, double pitch)
        {
            double c = Math.Cos(heading), s = Math.Sin(heading);
            var b = new V3(v.x * c - v.z * s, v.y, v.x * s + v.z * c);
            c = Math.Cos(pitch); s = Math.Sin(pitch);
            var a = new V3(b.x * c + b.y * s, -b.x * s + b.y * c, b.z);
            c = Math.Cos(roll); s = Math.Sin(roll);
            return new V3(a.x, a.y * c + a.z * s, -a.y * s + a.z * c);
        }

        struct Pierce { public V3 pos; public double s, lz; public char side, station; public int keyN, keyPlus; }
        struct HullE { public V3 pos; public double depth, lx; public bool set; }
        readonly List<Pierce> _pierce = new List<Pierce>(16);
        readonly double[] _ax = new double[NW], _az = new double[NW], _ak = new double[NW], _aom = new double[NW];
        readonly double[] _ba = new double[NW], _bha = new double[NW], _bph = new double[NW], _blam = new double[NW];
        readonly List<(double x, double z, double r, double k)> _list = new List<(double, double, double, double)>(16);

        /// <summary>One frame. camWeb: camera position in the web frame (SimToUnity.ToSim of the Unity position).</summary>
        public void Update(FoilSim sim, WaveModel waves, V3 camWeb)
        {
            var o = sim.Out;
            double t = o.T;
            double dt = SimMath.Clamp(_lastT == null ? 1.0 / 60 : t - _lastT.Value, 0, 0.1);
            Reset = _lastT != null && t < _lastT.Value - 1e-6;
            if (Reset)   // sim time reset: env.js clearSpray(); foam.clear(); fine.clear(); wake.clear(); hullDry = 0
            {
                _ventFlash[0] = _ventFlash[1] = 0; _ventPrev[0] = _ventPrev[1] = false;
                Foam?.Clear(); Spray?.Clear(); _hullDry[0] = _hullDry[1] = 0;
            }
            _lastT = t; Time = t; Dt = dt;

            // wind -> ripple clock, waves, glint roughness, noise
            double tws = o.Tws;   // app.js S.wind.tws: the true wind the sim sees (puffs included), m/s
            double kt = tws / KT, wf = SimMath.Clamp((kt - 4) / 16, 0, 1);
            WindKt = kt;
            _rippleT += dt * (0.45 + 0.9 * wf);
            RippleTime = _rippleT;
            double waveBase = waves != null ? waves.Base : -Math.PI / 2;
            WindDirX = Math.Cos(waveBase); WindDirZ = Math.Sin(waveBase);
            double target = SimMath.Clamp(Math.Pow(tws / (14 * KT), 1.5), 0.15, 2.0);
            if (!_waveScaleInit) { _waveScale = target; _waveScaleInit = true; }
            _waveScale += (target - _waveScale) * (1 - Math.Exp(-dt / 2.5));
            double chop = waves != null ? waves.Mix : 0;
            double crest = 0;
            if (waves != null)
            {
                double[] ax = _ax, az = _az, ak = _ak, aom = _aom, ba = _ba, bha = _bha, bph = _bph, blam = _blam;
                waves.FillUniforms(ax, az, ak, aom, ba, bha, bph, blam);
                for (int i = 0; i < NW; i++)
                {
                    WaveA[i * 4] = (float)ax[i]; WaveA[i * 4 + 1] = (float)az[i]; WaveA[i * 4 + 2] = (float)ak[i]; WaveA[i * 4 + 3] = (float)aom[i];
                    WaveB[i * 4] = (float)ba[i]; WaveB[i * 4 + 1] = (float)bha[i]; WaveB[i * 4 + 2] = (float)bph[i]; WaveB[i * 4 + 3] = (float)blam[i];
                }
                crest = waves.Crest();
            }
            ApplyMicro(_waveScale * (1 + 0.8 * chop), waveBase);
            Crest = Math.Max(0.02, crest * 0.95);
            BaseVar = (0.004 + 0.0012 * tws) * (1 + 0.6 * chop);
            double na = SimMath.Clamp(Math.Sqrt(tws / (14 * KT)), 0.35, 1.5);
            NoiseAmp = na; NoiseVar = 0.011 * na * na;
            DetailAmpX = 0.045 * DetailGain * na * (1 + 0.4 * chop); DetailAmpY = 0.04 * DetailGain * na * (1 + 0.6 * chop);
            if (Low) DetailAmpX = SimMath.Hypot(DetailAmpX, DetailAmpY);
            Whitecap = Math.Max(0.55 * Smooth(15 * KT, 21 * KT, tws), 0.4 * chop * Smooth(8 * KT, 14 * KT, tws));

            // under water?
            CamUnder = waves != null && camWeb.y < waves.HeightAt(camWeb.x, camWeb.z, t) - 0.01;

            // water grid follows the camera in whole cells
            GridOffX = Math.Round(camWeb.x / GridH0) * GridH0; GridOffZ = Math.Round(camWeb.z / GridH0) * GridH0;

            // boat frame
            double roll = o.Roll, heading = o.Heading, pitch = o.Pitch;
            var boatPos = new V3(o.Px, o.Ride, o.Pz);
            var f = Rotate(new V3(1, 0, 0), roll, heading, pitch);
            double fl = SimMath.Hypot(f.x, f.z);
            if (fl * fl < 1e-6) { BoatFwdX = 1; BoatFwdZ = 0; } else { BoatFwdX = f.x / fl; BoatFwdZ = f.z / fl; }
            BoatPosX = boatPos.x; BoatPosZ = boatPos.z;
            double speed = Math.Abs(o.U);

            // piercings (app.js: world position on the wave surface, strength by speed; rudders 0.6)
            _pierce.Clear();
            double strength = Math.Min(1, o.U / 7);
            foreach (var p in o.Piercings)
            {
                var w = Rotate(p.Local, roll, heading, pitch) + boatPos;
                if (waves != null) w = new V3(w.x, waves.HeightAt(w.x, w.z, t), w.z);
                var loc = RotateInv(w - boatPos, roll, heading, pitch);
                _pierce.Add(new Pierce
                {
                    pos = w, s = SimMath.Clamp(strength * (p.Seg.Rudder ? 0.6 : 1), 0, 1),
                    side = loc.z >= 0 ? 'S' : 'P', station = loc.x < -1.0 ? 'R' : 'M', lz = Math.Abs(loc.z),
                });
            }
            // stable sort by distance from the centreline (Array.prototype.sort is stable)
            for (int i = 1; i < _pierce.Count; i++)
            {
                var x = _pierce[i]; int j = i - 1;
                while (j >= 0 && _pierce[j].lz > x.lz) { _pierce[j + 1] = _pierce[j]; j--; }
                _pierce[j + 1] = x;
            }
            // keys follow where on the boat a piercing is: 'p' + side + station + round(lz / 0.3), '+' until unique
            for (int i = 0; i < _pierce.Count; i++)
            {
                var p = _pierce[i];
                p.keyN = (int)Math.Floor(p.lz / 0.3 + 0.5);
                p.keyPlus = 0;
                for (int j = 0; j < i; j++)
                {
                    var q = _pierce[j];
                    if (q.side == p.side && q.station == p.station && q.keyN == p.keyN && q.keyPlus == p.keyPlus) { p.keyPlus++; j = -1; }
                }
                _pierce[i] = p;
            }
            // hull contacts: bow-most and stern-most wet point per side
            HullE pBow = default, pStern = default, sBow = default, sStern = default;
            foreach (var c in o.Contacts)
            {
                if (!(c.Depth > 0.003)) continue;
                var w = Rotate(c.Local, roll, heading, pitch) + boatPos;
                var loc = RotateInv(w - boatPos, roll, heading, pitch);
                var e = new HullE { pos = w, depth = c.Depth, lx = loc.x, set = true };
                if (loc.z >= 0) { if (!sBow.set || e.lx > sBow.lx) sBow = e; if (!sStern.set || e.lx < sStern.lx) sStern = e; }
                else { if (!pBow.set || e.lx > pBow.lx) pBow = e; if (!pStern.set || e.lx < pStern.lx) pStern = e; }
            }

            _list.Clear();
            foreach (var p in _pierce) _list.Add((p.pos.x, p.pos.z, 0.35 + 0.45 * p.s, 0.55 * p.s));
            AddHull(pBow, pStern, speed);
            AddHull(sBow, sStern, speed);
            // ventilation flashes
            var vent = o.Ventilating;
            for (int i = 0; i < 2; i++)
            {
                bool on = vent[i];
                char sideKey = i == 0 ? 'P' : 'S';
                if (on && !_ventPrev[i]) _ventFlash[i] = 1;
                _ventPrev[i] = on;
                _ventFlash[i] = Math.Max(0, _ventFlash[i] - dt / 1.5);
                if (_ventFlash[i] > 0)
                {
                    V3 pos; bool found = false; pos = default;
                    foreach (var q in _pierce) if (q.side == sideKey && q.station == 'M') { pos = q.pos; found = true; break; }
                    if (!found) pos = Rotate(new V3(0.55, 0, sideKey == 'S' ? 0.8 : -0.8), roll, heading, pitch) + boatPos;
                    _list.Add((pos.x, pos.z, 0.6 + 1.2 * (1 - _ventFlash[i]), _ventFlash[i]));
                }
            }
            int shown = WakeOn ? 0 : _list.Count;   // env.js shaderContacts = useField ? [] : contactList
            for (int i = 0; i < NC; i++)
            {
                if (i < shown) SetContact(i, _list[i].x, _list[i].z, _list[i].r, _list[i].k); else SetContact(i, 0, 0, 1, 0);
            }
            ContactCount = Math.Min(NC, shown);

            WakeCount = 0;
            if (WakeOn) BuildWakeSources(o, boatPos, speed, roll, heading, pitch);
            FeedTrailsAndSpray(o, t, dt, tws, speed, pStern, sStern);
        }

        // env.js: long soft foam trails (with or without the field) at wet hull sterns and piercing struts, then the fine
        // foil spray. Hull keys stand for 'hP' / 'hS', strut keys are the piercing keys.
        void FeedTrailsAndSpray(SimOutput o, double t, double dt, double tws, double speed, HullE pStern, HullE sStern)
        {
            double flight = SimMath.Clamp(double.IsNaN(o.Flight) || double.IsInfinity(o.Flight) ? 0 : o.Flight, 0, 1);
            // app.js S.velocity: u along the heading, w to starboard (both horizontal)
            double ch = Math.Cos(o.Heading), sh = Math.Sin(o.Heading);
            var vel = new V3(ch * o.U + sh * o.W, 0, -sh * o.U + ch * o.W);
            double vlen = SimMath.Hypot(vel.x, vel.z);
            double vdx = vlen > 0.2 ? vel.x / vlen : BoatFwdX, vdz = vlen > 0.2 ? vel.z / vlen : BoatFwdZ;
            if (Foam != null)
            {
                double wetFade = 1 - flight;
                for (int i = 0; i < 2; i++)
                {
                    var h = i == 0 ? pStern : sStern;
                    int key = (4 << 24) | i;
                    if (!h.set)
                    {
                        // a hull that has left the water (no contact deeper than 3 mm for 0.2 s) fades its trail over 0.8 s
                        _hullDry[i] += dt;
                        if (_hullDry[i] >= 0.2 && _hullDry[i] - dt < 0.2) Foam.Release(key, t, 0.8);
                        continue;
                    }
                    _hullDry[i] = 0;
                    if (speed < 0.4) continue;
                    double a = 0.8 * SimMath.Clamp(h.depth * 5, 0, 1) * Smooth(0.4, 4, speed) * (0.25 + 0.75 * wetFade);
                    Foam.Feed(key, true, h.pos.x - BoatFwdX * 0.12, h.pos.z - BoatFwdZ * 0.12, vdx, vdz, a, speed, t);
                }
                if (speed > 0.8)
                    foreach (var p in _pierce)
                    {
                        double a = (p.station == 'R' ? 0.4 : 0.65) * p.s * Smooth(0.8, 5, speed) * (1 - (1 - EnvLookData.FoamFlyingScale) * flight);
                        Foam.Feed(KeyOfPierce(p), false, p.pos.x - vdx * 0.05, p.pos.z - vdz * 0.05, vdx, vdz, a, speed, t);
                    }
                FoamDriftX = 0; FoamDriftZ = -0.015 * tws;      // app.js: S.wind.trueDir = (0, 0, -1)
                Foam.Build(t);
            }
            if (Spray != null)
            {
                var fwd = new V3(BoatFwdX, 0, BoatFwdZ);
                Spray.Begin(dt, t, speed, flight, CamUnder, fwd, new V3(-fwd.z, 0, fwd.x), vel);
                foreach (var p in _pierce)
                    Spray.Pierce(KeyOfPierce(p), p.pos, p.s, p.station == 'R', p.station == 'M' ? _ventFlash[p.side == 'S' ? 1 : 0] : 0);
                Spray.End();
            }
        }

        // env.js "wakes": the field keeps the churn by the boat (FIELD_FOAM of it); wake.js draws the long foam trail
        void BuildWakeSources(SimOutput o, V3 boatPos, double speed, double roll, double heading, double pitch)
        {
            const double FIELD_FOAM = 0.6;
            double sp = SimMath.Clamp(speed / 4, 0, 1.2), sf = SimMath.Clamp(speed / 8.5, 0, 1.2);
            Span<char> id = stackalloc char[24];
            foreach (var p in _pierce)
            {
                bool rud = p.station == 'R';
                int len = PierceId(id, p);
                AddWakeSource(KeyOfPierce(p), WakeFieldStepper.PhaseOf(id.Slice(0, len)), p.pos.x, p.pos.z, rud ? 0.13 : 0.17,
                    (rud ? 15 : 24) * p.s * sp, FIELD_FOAM * (rud ? 9 : 22) * p.s * sf, (rud ? 5 : 12) * p.s * sf, 0.65);
            }
            int ci = 0;
            foreach (var c in o.Contacts)
            {
                int i = ci++;
                if (!(c.Depth > 0.004)) continue;
                var w = Rotate(c.Local, roll, heading, pitch) + boatPos;
                var loc = RotateInv(w - boatPos, roll, heading, pitch);
                double dep = SimMath.Clamp(c.Depth * 4, 0, 1);
                bool stern = loc.x < -1.0, bow = loc.x > 1.0;
                int len = HullId(id, i + 1);
                AddWakeSource((2 << 24) | (i + 1), WakeFieldStepper.PhaseOf(id.Slice(0, len)), w.x, w.z, 0.34, 16 * dep * SimMath.Clamp(speed / 3, 0.15, 1.2),
                    FIELD_FOAM * (stern ? 14 : bow ? 7 : 2) * dep * SimMath.Clamp((speed - 0.6) / 6, 0, 1.2),
                    (stern ? 8 : 2) * dep * SimMath.Clamp(speed / 6, 0, 1.2), 0.25);
            }
            for (int i = 0; i < 2; i++)
            {
                if (_ventFlash[i] <= 0) continue;
                char sideKey = i == 0 ? 'P' : 'S';
                V3 pos = default; bool found = false;
                foreach (var q in _pierce) if (q.side == sideKey && q.station == 'M') { pos = q.pos; found = true; break; }
                if (!found) pos = Rotate(new V3(0.55, 0, sideKey == 'S' ? 0.8 : -0.8), roll, heading, pitch) + boatPos;
                double fl = _ventFlash[i];
                id[0] = 'v'; id[1] = (char)('0' + i);
                AddWakeSource((3 << 24) | i, WakeFieldStepper.PhaseOf(id.Slice(0, 2)), pos.x, pos.z, 0.35 + 0.5 * (1 - fl), 30 * fl, 30 * fl, 22 * fl, 0.2);
            }
            double back = WakeW * 0.25;
            WakeCentreX = boatPos.x - BoatFwdX * back; WakeCentreZ = boatPos.z - BoatFwdZ * back;
        }

        void AddWakeSource(int key, double phase, double x, double z, double r, double push, double foam, double bub, double osc)
        {
            if (WakeCount >= WakeSources.Length) return;
            WakeSources[WakeCount++] = new WakeSource { Id = key, Phase = phase, X = x, Z = z, R = r, Push = push, Foam = foam, Bub = bub, Osc = osc };
        }

        static int KeyOfPierce(Pierce p) => (1 << 24) | ((p.side == 'S' ? 1 : 0) << 23) | ((p.station == 'R' ? 1 : 0) << 22) | ((p.keyN & 0x3FFF) << 8) | (p.keyPlus & 0xFF);

        /// <summary>The web build's piercing id: 'p' + side + station + round(lz / 0.3), then a '+' per clash.</summary>
        static int PierceId(Span<char> id, Pierce p)
        {
            int n = 0;
            id[n++] = 'p'; id[n++] = p.side; id[n++] = p.station;
            n += WriteInt(id.Slice(n), p.keyN);
            for (int k = 0; k < p.keyPlus && n < id.Length; k++) id[n++] = '+';
            return n;
        }

        static int HullId(Span<char> id, int k) { id[0] = 'h'; return 1 + WriteInt(id.Slice(1), k); }

        static int WriteInt(Span<char> dst, int v)
        {
            if (v == 0) { dst[0] = '0'; return 1; }
            int n = 0, t = v;
            while (t > 0) { n++; t /= 10; }
            for (int i = n - 1; i >= 0; i--) { dst[i] = (char)('0' + v % 10); v /= 10; }
            return n;
        }

        void AddHullPoint(HullE e, double speed)
        {
            if (!e.set) return;
            double k = SimMath.Clamp(e.depth * 5, 0, 1) * SimMath.Clamp(speed / 3, 0.15, 1);
            _list.Add((e.pos.x, e.pos.z, 0.55 + e.depth * 2, 0.6 * k));
        }

        void AddHull(HullE bow, HullE stern, double speed)
        {
            AddHullPoint(bow, speed);
            AddHullPoint(stern, speed);
            // one wet point is both bow-most and stern-most: env.js pushes it twice, then pops one
            if (bow.set && stern.set && bow.pos.x == stern.pos.x && bow.pos.z == stern.pos.z && bow.depth == stern.depth) _list.RemoveAt(_list.Count - 1);
        }

        /// <summary>The web build's water grid (env.js waterGeo): vertex coordinate per index, and the spacing at it.</summary>
        public static void GridAxis(bool low, double extent, out double[] coord, out double[] spacing)
        {
            double H0 = low ? 0.18 : 0.25; int I0 = low ? 24 : 48, HALF = low ? 90 : 191;
            double A = (extent - H0 * HALF) / Math.Pow(HALF - I0, 4);
            var X = new double[HALF + 1];
            for (int i = 0; i <= HALF; i++) X[i] = H0 * i + (i > I0 ? A * Math.Pow(i - I0, 4) : 0);
            int n = HALF * 2 + 1;
            coord = new double[n]; spacing = new double[n];
            for (int i = -HALF; i <= HALF; i++)
            {
                int a = Math.Abs(i);
                coord[i + HALF] = Math.Sign(i) * X[a];
                double s1 = a < HALF ? X[a + 1] - X[a] : X[a] - X[a - 1];
                double s0 = a > 0 ? X[a] - X[a - 1] : s1;
                spacing[i + HALF] = Math.Max(s0, s1);
            }
        }
    }
}
