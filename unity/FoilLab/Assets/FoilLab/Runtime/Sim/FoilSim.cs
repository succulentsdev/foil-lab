// FoilSim.cs — fixed-step rigid-body force model (physics.js createSim), ported expression for expression.
// Level frame: x = boat heading (horizontal), y = up, z = starboard (horizontal). Boat attitude R = Rz(pitch)·Rx(roll).
// World: heading ψ maps local +x to (cosψ, 0, −sinψ) and +z to (sinψ, 0, cosψ) in the web build's right-handed world;
// SimToUnity converts to Unity's left-handed scene once per frame. Nothing here touches UnityEngine.
//
// JS → C# notes: `x ?? d` and `x || d` keep their exact semantics (nullable fields, SimMath.OrElse); state that JS keeps
// across reset() (rollI, the wind field, shiftNow, the previous step's out.flight / out.ride, the cant array cgBoat reads)
// is kept the same way, so a reset run matches the web build step for step. The step allocates nothing.
using System;
using System.Collections.Generic;
using static FoilLab.Sim.SimMath;

namespace FoilLab.Sim
{
    public sealed class FoilSim
    {
        public const int Hz = 120;   // constants.SIM.hz

        public BoatParams Boat { get; private set; }
        public readonly SimControls Ctl;
        public readonly SimState St = new SimState();
        public readonly SimOutput Out = new SimOutput();
        public IWaveField Waves { get; private set; }

        readonly List<FoilSegment> _segsMain = new List<FoilSegment>(32), _segsRud = new List<FoilSegment>(8);
        public IReadOnlyList<FoilSegment> MainSegments => _segsMain;
        public IReadOnlyList<FoilSegment> RudderSegments => _segsRud;

        bool _outValid;                // physics.js out starts empty: out.flight ?? 1 / ?? 0 read "undefined" before the first step
        Contact[] _contacts = Array.Empty<Contact>();

        // per-step frame (physics.js closures)
        double _cps0, _sps0, _originY, _cth, _sth, _cph, _sph, _ob;
        V3 _origin, _cgPos, _omega, _vCG, _F, _M;
        bool _hasWaves;
        double _liftVert, _liftMain, _liftRudder, _foilDrag, _drive, _sideF, _rakeRad, _lee, _fx, _fz;
        readonly double[] _liftSide = new double[2], _wetSide = new double[2];
        readonly bool[] _ventNow = new bool[2];

        public FoilSim(string boatClass = "hobie", SimControls initial = null, IWaveField waves = null, ResetOptions reset = null)
        {
            Boat = BoatClasses.Create(boatClass);
            Ctl = initial != null ? initial.Clone() : new SimControls();
            Waves = waves;
            Reset(reset);
        }

        /// <summary>physics.setBoatClass for this sim. Call Reset() afterwards so the foils are rebuilt.</summary>
        public string SetBoatClass(string id) { Boat = BoatClasses.Create(id); return Boat.Id; }

        public void SetWaves(IWaveField w) { Waves = w; Waves?.SetPhysLength(0.6 * Boat.Hull.Length); }

        // ---------------------------------------------------------------- helpers bound to the boat
        double[] _zs = Array.Empty<double>();   // lateral buoyancy points, cached at Reset (the step allocates nothing)
        double[] HullZs() => Boat.Hull.SpringPointsZ ?? new[] { -Boat.Hull.CentreZ, Boat.Hull.CentreZ };
        double ZWeight(int iz, int n) => Boat.Hull.SpringWeightsZ != null ? Boat.Hull.SpringWeightsZ[iz] : 1.0 / n;
        double KeelY(double x)
        {
            double u = x / Boat.Hull.HalfLength;
            return (x >= 0 ? Boat.Hull.RockerBow : Boat.Hull.RockerStern) * u * u;
        }

        static readonly SailPolar SAIL_SOFT = SailPolar.Soft();

        static void SailCoeffs(double alpha, SailPolar P, out double CL, out double CD, out double luff)
        {
            double la = P.LuffAlpha;
            luff = Clamp((la - alpha) / la, 0, 1);
            double ap = P.AlphaPeak, cm = P.ClMax, cl;
            if (alpha <= 0) cl = 0.15 * Math.Sin(alpha * 3);
            else if (alpha < ap) cl = cm * Math.Sin((alpha / ap) * Math.PI / 2);
            else cl = cm - 0.50 * Clamp((alpha - ap) / (Math.PI / 2 - ap), 0, 1.3);
            double sep = Math.Max(0, alpha - (ap - 0.05)), ss = Math.Sin(sep);
            CD = P.Cd0 + P.KInduced * cl * cl + 1.15 * (ss * ss) + 0.06 * luff;
            CL = cl * (1 - 0.85 * luff);
        }

        /// <summary>Flight-rake schedule: once flying, ease from the sailor's rake toward RAKE_FLY.Min as she speeds up.</summary>
        public static double FlightRake(double baseRake, double flight, double speedKt)
        {
            var RF = RakeFlyParams.Default;
            if (!(flight >= 0.5) || baseRake <= RF.Min) return baseRake;
            double f = Clamp((speedKt - RF.FromKt) / RF.SpanKt, 0, 1);
            return baseRake + (RF.Min - baseRake) * f * f * (3 - 2 * f);
        }

        // ---------------------------------------------------------------- segments
        void AddSide(FoilDef f, int sign, int side, bool rudder, List<FoilSegment> into)
        {
            foreach (var g in Foils.SideSegments(f, sign))
                into.Add(new FoilSegment { A = g.A, B = g.B, Chord = g.Chord, Kind = g.Kind, Elevator = g.Elevator, Flap = g.Flap, Side = side, Rudder = rudder });
        }
        void Both(FoilDef g, bool rudder, List<FoilSegment> into)
        {
            into.Clear();
            if (g.Centre) AddSide(g, 1, 1, rudder, into);
            else { AddSide(g, -1, 0, rudder, into); AddSide(g, 1, 1, rudder, into); }
        }

        void BuildSegs()
        {
            var cf = Boat.Foil;
            var f = cf != null ? cf.Main : Foils.Get(Ctl.Foil);
            var rf = cf != null ? cf.Rudder : Foils.RudderFoil;
            Both(f, false, _segsMain);
            Both(rf, true, _segsRud);
            if (cf == null && Ctl.Foil == FoilType.N) _segsRud.RemoveAll(s => s.Elevator);   // stock rudders: no elevator
            var xAxis = new V3(1, 0, 0);
            foreach (var list in new[] { _segsMain, _segsRud })
                foreach (var s in list)
                {
                    var span = (s.B - s.A).Normalized;
                    var n = V3.Cross(span, xAxis).Normalized;   // perpendicular to span and chord (boat frame)
                    if (n.y < -1e-6 || (Math.Abs(n.y) < 1e-6 && n.z < 0)) n = n * -1;
                    s.N = n; s.Span = span; s.LenFull = (s.B - s.A).Length;
                    s.IsWing = s.Kind == FoilKind.Wing;
                    s.Flat = s.IsWing && n.y > 0.95;
                    s.A0 = s.A; s.B0 = s.B; s.N0 = s.N;
                    s.RollSgn = 0;
                }
            // helmsman scaling: yaw moment per rad of rudder per (m/s)² (about 60 % of each blade immersed)
            double cgx = Boat.Crew.CgBoatX, sumX = 0, sumK = 0; int nr = 0;
            foreach (var s in _segsRud) if (!s.Elevator) { sumX += Math.Abs(s.A.x - cgx); nr++; }
            St.RudX = nr > 0 ? sumX / nr : 2;
            foreach (var s in _segsRud) if (!s.Elevator) sumK += 0.6 * s.LenFull * s.Chord * Math.Abs(s.A.x - cgx);
            St.RudK = Math.Max(1e-3, 0.5 * RHO_WATER * Boat.Hydro.StrutSlope * sumK);
            // differential (aileron) flap: +1 on the inboard half of each board's wing, −1 on the outboard half
            for (int side = 0; side < 2; side++)
            {
                double zc = 0; int cnt = 0;
                foreach (var g in _segsMain) if (g.Side == side && g.Flap) { zc += Math.Abs(g.A.z + g.B.z) / 2; cnt++; }
                if (cnt == 0) continue;
                zc /= cnt;
                foreach (var g in _segsMain) if (g.Side == side && g.Flap) g.RollSgn = Math.Abs(g.A.z + g.B.z) / 2 < zc ? 1 : -1;
            }
        }

        // ---- class boards: retract up the case (AC50, IMOCA) or cant the arm about its pivot (AC75) ----
        static V3 CantPose(CantParams C, int side, double c, V3 p)
        {
            if (!C.Arms) return new V3(p.x, p.y + C.YOffset * c, p.z);
            double sg = side != 0 ? 1 : -1, a = sg * C.Raise * c, ca = Math.Cos(a), sa = Math.Sin(a);
            double dz = p.z - sg * C.PivotZ, dy = p.y - C.PivotY;
            return new V3(p.x, C.PivotY + dz * sa + dy * ca, sg * C.PivotZ + dz * ca - dy * sa);
        }

        void UpdateCant(double dt)
        {
            var C = Boat.Foil?.Cant;
            if (C == null) return;
            double kt = St.U / KT;
            if (kt < C.DownKt) St.CantDisp = true; else if (kt > C.UpKt) St.CantDisp = false;
            // recovery: hull down and rolled well to windward (the raised arm / board is pulling her over) -> drop it too
            double hlC = -St.Ph * St.TackSide * R2D;
            if ((_outValid ? Out.Flight : 1) < 0.2 && hlC < -8) St.CantDisp = true;
            St.TackT += dt;
            int ww = St.TackSide > 0 ? 1 : 0; double rate = dt / C.Travel;
            for (int side = 0; side < 2; side++)
            {
                double tgt = side == ww && !St.CantDisp && St.TackT > C.BothDownT ? 1 : 0;
                St.Cant[side] = dt > 0 ? St.Cant[side] + Clamp(tgt - St.Cant[side], -rate, rate) : St.Cant[side];
            }
            foreach (var s in _segsMain)
            {
                double c = St.Cant[s.Side];
                s.A = CantPose(C, s.Side, c, s.A0); s.B = CantPose(C, s.Side, c, s.B0);
                if (C.Arms)
                {
                    var piv = new V3(0, C.PivotY, (s.Side != 0 ? 1 : -1) * C.PivotZ);
                    var o = CantPose(C, s.Side, c, piv);
                    var q = CantPose(C, s.Side, c, s.N0 + piv);
                    s.N = q - o;
                }
            }
        }

        CrewPos CrewGeom()
        {
            var cr = Boat.Crew;
            double lever = cr.Lever(Ctl.CrewMode) * (cr.AutoHike != null ? St.Hike : 1);
            int side = St.TackSide;   // +1: starboard is windward
            double x = Lerp(cr.XMin, cr.XMax, (Ctl.CrewX + 1) / 2);
            // trapeze uses the hiking CG height on purpose (the lever is what changes)
            double y = (Ctl.CrewMode == CrewMode.Trapeze ? 0.75 : Ctl.CrewMode == CrewMode.Hike ? 0.75 : 0.85) + (Boat.Hull.TramY - 0.45);
            return new CrewPos { x = x, y = y, z = side * lever, lever = lever };
        }

        V3 CgBoat()
        {
            double m = Boat.Mass.Total, mc = Boat.Mass.Crew;
            var C = Boat.Foil?.Cant;
            double ma = C != null && C.ArmMass != 0 ? C.ArmMass : 0;
            double mb = Boat.Mass.Boat - 2 * ma;
            var c = St.Crew;
            double x = mb * Boat.Crew.CgBoatX + mc * c.x, y = mb * Boat.Crew.CgBoatY + mc * c.y, z = mc * c.z;
            if (ma != 0)
                for (int side = 0; side < 2; side++)
                {
                    double sg = side != 0 ? 1 : -1;
                    var p = CantPose(C, side, St.Cant != null ? St.Cant[side] : 0, new V3(Boat.Foil.X, C.ArmCgY, sg * C.ArmCgZ));
                    x += ma * p.x; y += ma * p.y; z += ma * p.z;
                }
            return new V3(x / m, y / m, z / m);
        }

        // Heading for a TWA on the current (commanded) tack; with wind shifts the helmsman holds the TWA
        double PsiForTwa(double twa)
        {
            double b = St.TackCmd < 0 ? Math.PI - (twa - 90) * D2R : (twa - 90) * D2R;
            return b - (Ctl.Yaw != YawMode.Classic ? OrElse(St.ShiftNow, 0) : 0);
        }

        /// <summary>Tack / gybe hook: put the wind on the other side; the helm keeps the same TWA on the new tack.</summary>
        public void SetTackSide(int side)
        {
            int sd = side < 0 ? -1 : 1;
            St.TackCmd = sd;
            if (Ctl.Yaw == YawMode.Classic || Ctl.Helm == HelmMode.Rudder)
            {
                if (sd != St.TackSide) St.TackT = 0;
                St.TackSide = sd;
            }
            St.PsiTarget = PsiForTwa(Ctl.Twa);
        }

        public void SetControls(ControlPatch c)
        {
            if (c == null) return;
            bool foilChanged = c.Foil.HasValue && c.Foil.Value != Ctl.Foil;
            c.ApplyTo(Ctl);
            if (foilChanged) BuildSegs();
            if (c.Twa.HasValue) St.PsiTarget = PsiForTwa(Ctl.Twa);
        }

        public void Reset(ResetOptions opts = null)
        {
            opts = opts ?? new ResetOptions();
            opts.Controls?.ApplyTo(Ctl);
            BuildSegs();
            var st = St;
            st.T = 0;
            st.U = opts.U0 ?? 0.8;
            st.W = 0; st.Yc = 0; st.Vy = 0;
            st.Th = 0; st.Q = 0; st.Ph = 0; st.P = 0;
            st.TackSide = opts.TackSide == -1 ? -1 : 1;
            st.TackCmd = st.TackSide; st.JibTack = st.TackSide;
            st.Psi = PsiForTwa(Ctl.Twa); st.PsiTarget = st.Psi;
            st.Px = opts.Px.HasValue && IsFinite(opts.Px.Value) ? opts.Px.Value : 0;
            st.Pz = opts.Pz.HasValue && IsFinite(opts.Pz.Value) ? opts.Pz.Value : 0;
            st.Ease = 0; st.EaseI = 0;
            st.Vent = new[] { new VentState(), new VentState() };
            st.VentRud = new[] { new VentState(), new VentState() };
            st.Hike = Boat.Crew.AutoHike != null ? Boat.Crew.AutoHike.Min : 1;
            st.Crew = CrewGeom();
            st.CgB = CgBoat();
            st.Capsized = false;
            st.ReT = 0; st.WasWet = true; st.WasVent = false;
            st.RakeTrim = 0;
            st.RakeUsed = Ctl.Rake;
            st.Flap = 0; st.FlapI = 0; st.FlapRoll = 0; st.Elev = 0; st.CantUp = 0;
            st.Cant = new double[2]; st.TackT = 99; st.CantDisp = true; st.R = 0;
            st.Delta = 0; st.HelmI = 0;
            UpdateCant(0);
            Waves?.SetPhysLength(0.6 * Boat.Hull.Length);
            // settle: CG height such that the origin starts ~10 cm sunk
            st.Yc = -0.11 + V3.Rot(st.CgB, 1, 0, 1, 0).y;
            st.Accum = 0;
            _zs = HullZs();
            int nPts = Boat.Hull.SpringPointsX.Length * _zs.Length;
            if (_contacts.Length != nPts) _contacts = new Contact[nPts];
            Step(0);
        }

        static bool IsFinite(double v) => !double.IsNaN(v) && !double.IsInfinity(v);

        // ---------------------------------------------------------------- per-step sampling
        double WorldX(V3 pL) => St.Px + pL.x * _cps0 + pL.z * _sps0;
        double WorldZ(V3 pL) => St.Pz - pL.x * _sps0 + pL.z * _cps0;
        double Surf(V3 pL) => _hasWaves ? Waves.HeightAt(WorldX(pL), WorldZ(pL), St.T, true) : 0;
        V3 VelAt(V3 pL) => _vCG + V3.Cross(_omega, pL - _cgPos);
        V3 WaterVel(V3 pL)
        {
            if (!_hasWaves) return V3.Zero;
            Waves.VelocityAt(WorldX(pL), pL.y, WorldZ(pL), St.T, true, out double ox, out double oy, out double oz);
            return new V3((ox * _cps0 - oz * _sps0) * _ob, oy * _ob, (ox * _sps0 + oz * _cps0) * _ob);
        }
        V3 RelVel(V3 pL) => VelAt(pL) - WaterVel(pL);
        void ApplyAt(V3 pL, V3 f) { _F = _F + f; _M = _M + V3.Cross(pL - _cgPos, f); }
        V3 ToLevel(V3 pB) => _origin + V3.Rot(pB, _cth, _sth, _cph, _sph);

        // ---------------------------------------------------------------- one fixed step
        public SimOutput Step(double dt)
        {
            var st = St; var H = Boat.Hydro; var hull = Boat.Hull; var mass = Boat.Mass;
            double m = mass.Total;
            UpdateCant(dt);
            // dinghy auto-hike: hike out while she heels past the target, come in when she heels to windward
            var AH = Boat.Crew.AutoHike;
            if (AH != null && dt > 0)
            {
                double tgt = Lerp(AH.UpwindDeg, AH.ReachDeg, Clamp((Ctl.Twa - 60) / 50, 0, 1));
                double hl = -st.Ph * st.TackSide * R2D, hr = -st.P * st.TackSide * R2D;
                st.Hike = Clamp(st.Hike + dt * AH.Rate * (hl - tgt + 1.5 * hr), AH.Min, 1);
            }
            // crew moves smoothly (≈0.6 s), keeping the origin fixed while the CG shifts
            var cTarget = CrewGeom();
            double kc = dt > 0 ? 1 - Math.Exp(-dt / 0.25) : 1;
            double c0 = Math.Cos(st.Th), s0 = Math.Sin(st.Th), c1 = Math.Cos(st.Ph), s1 = Math.Sin(st.Ph);
            double originY = st.Yc - V3.Rot(st.CgB, c0, s0, c1, s1).y;
            st.Crew = new CrewPos { x = Lerp(st.Crew.x, cTarget.x, kc), y = Lerp(st.Crew.y, cTarget.y, kc), z = Lerp(st.Crew.z, cTarget.z, kc), lever = cTarget.lever };
            st.CgB = CgBoat();
            st.Yc = originY + V3.Rot(st.CgB, c0, s0, c1, s1).y;

            // ---- rudder: the tiller or the helmsman's yaw-rate loop, slewed at a speed-sensitive rate ----
            bool dyn = Ctl.Yaw != YawMode.Classic;
            double dMax = H.RudderMaxDeg * D2R;
            if (dyn && dt > 0)
            {
                double dCmd;
                if (Ctl.Helm == HelmMode.Rudder) dCmd = Clamp(Ctl.Rudder * D2R, -dMax, dMax);
                else
                {
                    double Iy = mass.YawInertia;
                    if (OrElse(st.ShiftNow, 0) != 0) st.PsiTarget = PsiForTwa(Ctl.Twa);   // track the shifting wind
                    double rDes = Clamp(H.HelmKpsi * WrapPi(st.PsiTarget - st.Psi), -H.YawRateMax, H.YawRateMax);
                    double uh = Math.Max(Math.Abs(st.U), 2);
                    double per = Iy / (st.RudK * uh * uh);
                    double damp = st.RudX / uh;
                    double e = rDes - st.R;
                    double raw = H.HelmFF * damp * rDes + (H.HelmWc * per + H.HelmKd * damp) * e + st.HelmI;
                    if (Math.Abs(raw) < dMax || raw * e < 0)
                    {
                        double iMax = H.HelmIMaxDeg * D2R;
                        st.HelmI = Clamp(st.HelmI + dt * H.HelmWi * (H.HelmWc * per + H.HelmKd * damp) * e, -iMax, iMax);
                    }
                    double dHelm = Math.Min(dMax, H.StallDeg * D2R * 1.1 + Math.Abs(st.R) * st.RudX / uh);
                    dCmd = Clamp(raw, -dHelm, dHelm);
                    if (st.U < -0.2) { dCmd = -dCmd; st.HelmI = 0; }   // going astern the rudder works reversed
                }
                double rate = H.RudderRateDeg * D2R / (1 + Math.Abs(st.U) / KT / H.RudderRateKt);
                st.Delta += Clamp(dCmd - st.Delta, -rate * dt, rate * dt);
            }
            else if (!dyn) st.Delta = 0;

            _cth = c0; _sth = s0; _cph = c1; _sph = s1;
            V3 cgL = V3.Rot(st.CgB, _cth, _sth, _cph, _sph);
            _originY = originY;
            _origin = new V3(0, originY, 0);
            _cgPos = _origin + cgL;
            _omega = new V3(st.P, dyn ? st.R : 0, st.Q);
            _vCG = new V3(st.U, st.Vy, st.W);
            _cps0 = Math.Cos(st.Psi); _sps0 = Math.Sin(st.Psi);
            _hasWaves = Waves != null;
            bool sync = _hasWaves && Waves.PhysicsSync;
            _ob = sync ? H.OrbitalBlend : 1;
            _F = new V3(0, -m * G, 0);
            _M = V3.Zero;

            // ---- hull buoyancy + hull drag ----
            double buoy = 0, wetArea = 0;
            double Fr = Math.Abs(st.U) / Math.Sqrt(G * hull.Length);
            var zs = _zs; int nX = hull.SpringPointsX.Length, nZ = zs.Length;
            double kSt = hull.WaterplaneStiffness / nX;
            double fyMin = -0.7 * m * G / (nX * nZ), rd = H.RefDraft;
            int nWet = 0, ci = 0;
            for (int iz = 0; iz < nZ; iz++)
            {
                double zw = ZWeight(iz, nZ);
                double kPt = kSt * zw, dmp = H.BuoyDamp;
                for (int ix = 0; ix < nX; ix++)
                {
                    double x = hull.SpringPointsX[ix];
                    double xr = x / hull.HalfLength, kx = xr > 0.2 ? 1.45 : xr < -0.2 ? 1.15 : 0.4;
                    var pB = new V3(x, KeelY(x), zs[iz]);
                    var pL = ToLevel(pB);
                    double depth = Surf(pL) - pL.y;
                    _contacts[ci++] = new Contact { Local = pB, Depth = depth };
                    if (depth > 0)
                    {
                        var v = RelVel(pL);
                        double d = Math.Min(depth, hull.Depth);
                        double fy = kPt * kx * d * (1 + H.BuoyFrK * Clamp(Fr - 0.35, 0, 1.2)) - dmp * v.y;
                        fy = Math.Max(fy, fyMin);
                        buoy += Math.Max(fy, 0); nWet++;
                        // lateral hull grip: weighted forward, lift-like (scales with the flow speed past the hull)
                        double gw = dyn ? (Ctl.HullLatK ?? H.HullLatK) * Math.Max(0.1, 1 + H.HullClrFwd * xr) * Clamp(Hypot(st.U, st.W) / H.HullGripRefU, H.HullGripMin, 1.5) : 1;
                        ApplyAt(pL, new V3(0, fy, -dmp * 2.5 * gw * v.z * Math.Min(1, depth / rd)));
                        double a = H.HullWetAreaPt * zw * nZ * Math.Pow(Clamp(depth / rd, 0, 3), 0.6);
                        wetArea += a;
                        // friction drag; monohull side points are roll-stiffness stand-ins, so their drag acts on the centreline
                        double qv = 0.5 * RHO_WATER * v.x * Math.Abs(v.x);
                        ApplyAt(hull.SpringPointsZ != null ? ToLevel(new V3(x, KeelY(x), 0)) : pL, new V3(-qv * a * H.HullCf, 0, 0));
                    }
                }
            }
            // wave-making: scales with the weight the hulls still carry
            double hq = (Fr - H.WaveHumpFr) / H.WaveHumpW;
            double cw = H.WaveBase * Clamp(Fr / 0.3, 0, 1) + H.WaveHump * Math.Exp(-(hq * hq));
            double waveDrag = buoy * cw * Sign(st.U);
            ApplyAt(new V3(_cgPos.x, originY, 0), new V3(-waveDrag, 0, 0));
            // planing lift (ILCA, skiffs, IMOCA)
            double planeLift = 0;
            var PL = H.Planing;
            if (PL != null && nWet > 0)
            {
                double ramp = Clamp((Fr - PL.FrStart) / (PL.FrFull - PL.FrStart), 0, 1);
                double cl = PL.Cl0 + PL.ClPitch * Clamp(st.Th, 0, PL.PitchMax);
                double wetK = Clamp(wetArea / (H.HullWetAreaPt * nX * nZ), 0, 1);
                planeLift = Math.Min(0.5 * RHO_WATER * st.U * st.U * PL.LiftK * cl * ramp * wetK, 0.9 * m * G);
                double dPlane = planeLift * Math.Max(Math.Tan(st.Th), 0.035);
                ApplyAt(ToLevel(new V3(PL.XCP, 0, 0)), new V3(-dPlane, planeLift, 0));
                _M = new V3(_M.x, _M.y, _M.z + planeLift * OrElse(PL.PitchBias ?? 0, 0) * (1 - st.Th / OrElse(PL.TrimEq ?? 0, 0.07)));
            }

            // ---- foils ----
            _liftVert = 0; _liftMain = 0; _liftRudder = 0; _foilDrag = 0;
            _liftSide[0] = _liftSide[1] = 0; _wetSide[0] = _wetSide[1] = 0;
            _ventNow[0] = _ventNow[1] = false;
            Out.Piercings.Clear();
            var cf = Boat.Foil; var rc = cf?.RideCtl;
            double flightPrev = _outValid ? Out.Flight : 0, ridePrev = _outValid ? Out.Ride : 0;
            if (rc != null) st.RakeUsed = Ctl.AutoRake ? rc.Rake0 : Ctl.Rake;
            else if (Ctl.AutoRake && Ctl.Foil != FoilType.T && Ctl.Foil != FoilType.N)
            {
                var RF = cf?.RakeFly ?? RakeFlyParams.Default; var R0 = RakeFlyParams.Default;
                double fl = flightPrev;
                if (dt > 0 && fl >= 0.5) st.RakeTrim = Clamp(st.RakeTrim + dt * RF.KI * (RF.RideT - ridePrev), -R0.Min, Math.Max(0, Ctl.Rake - R0.Min));
                double rt = fl >= 0.5 ? Clamp(FlightRake(Ctl.Rake, fl, st.U / KT) + st.RakeTrim, 0, Math.Max(Ctl.Rake, R0.Min)) : Ctl.Rake;
                if (dt > 0) st.RakeUsed += (rt - st.RakeUsed) * (1 - Math.Exp(-dt / R0.Tau));
            }
            else st.RakeUsed = Ctl.Rake;
            double kD = cf?.RakeFly?.KD ?? RakeFlyParams.Default.KD ?? 0;
            double rakeD = rc == null && Ctl.AutoRake && Ctl.Foil != FoilType.T && Ctl.Foil != FoilType.N && flightPrev >= 0.5 ? kD * st.Vy : 0;
            _rakeRad = (st.RakeUsed - rakeD) * D2R;
            // ride-height flap (AC75 / AC50 FCS)
            double? rideTarget = null;
            if (rc != null && dt > 0)
            {
                if (Ctl.AutoRake)
                {
                    rideTarget = rc.Target + Clamp((Ctl.Rake - 4) * 0.15, -0.4, 0.5);
                    double e = rideTarget.Value - originY;
                    if (flightPrev > 0.5) st.FlapI = Clamp(st.FlapI + dt * rc.Ki * e, -rc.Max, rc.Max);
                    double tgt = Clamp(rc.Kp * e - rc.Kd * st.Vy + st.FlapI - OrElse(rc.Kh, 0) * Math.Max(0, st.Ph * st.TackSide), -rc.Max, rc.Max);
                    st.Flap += (tgt - st.Flap) * (1 - Math.Exp(-dt / 0.12));
                    double hl = -st.Ph * st.TackSide * R2D, hr = -st.P * st.TackSide * R2D;
                    bool flying = flightPrev > 0.3;
                    st.RollI = flying ? Clamp(OrElse(st.RollI, 0) + dt * rc.Kri * (rc.HeelT - hl), 0, rc.RollMax) : 0;
                    double rTgt = flying ? Clamp(rc.Kr * (rc.HeelT - hl) - rc.Krd * hr + st.RollI, 0, rc.RollMax) : 0;
                    st.FlapRoll += (rTgt - st.FlapRoll) * (1 - Math.Exp(-dt / 0.1));
                    double eTgt = Clamp(rc.KpP * (st.Th - rc.PitchT * D2R) + rc.KdP * st.Q, -rc.ElevMax, rc.ElevMax);
                    st.Elev += (eTgt - st.Elev) * (1 - Math.Exp(-dt / 0.1));
                }
                else { st.Flap *= Math.Exp(-dt / 0.3); st.FlapI = 0; st.FlapRoll = 0; st.Elev = 0; }
            }
            st.CantUp = cf?.Cant != null ? st.Cant[st.TackSide > 0 ? 1 : 0] : 0;
            const int upSide = -1;   // boards are moved by UpdateCant: a raised one is simply out of the water
            for (int i = 0; i < _segsMain.Count; i++) if (_segsMain[i].Side != upSide) DoSeg(_segsMain[i], rc != null);
            for (int i = 0; i < _segsRud.Count; i++) DoSeg(_segsRud[i], rc != null);
            // ventilation recovery (horizontal wings: depth + time; piercing: alpha back down)
            for (int side = 0; side < 2; side++)
            {
                RampVent(st.Vent[side], dt); RampVent(st.VentRud[side], dt);
                var v = st.Vent[side];
                if (v.On && st.Cant != null && st.Cant[side] > 0.5) v.On = false;   // board raised clear
                if (v.On)
                {
                    v.T += dt;
                    double deep = FoilTopDepth(side);
                    double flatChord = 0.15;
                    foreach (var g in _segsMain) if (g.Side == side && g.Flat) { flatChord = g.Chord; break; }
                    if (v.Kind == VentKind.Flat) { if (v.T > H.VentExitTime && deep > H.VentExitDepth * flatChord) v.On = false; }
                    else if (v.T > H.VentExitTime && v.Alpha < 6 * D2R) v.On = false;
                    v.Alpha = 0;
                }
                var r = st.VentRud[side];
                if (r.On)
                {
                    r.T += dt;
                    var rL = ToLevel(new V3(Boat.Rudder.X, Boat.Rudder.TipY, (side != 0 ? 1 : -1) * Boat.Rudder.Z));
                    double d = Surf(rL) - rL.y;
                    if (r.T > H.VentExitTime && d > H.VentExitDepth * Boat.Rudder.ElevatorChord) r.On = false;
                }
            }

            // ---- crest re-entry (a hull touching down again, or a ventilated main foil biting again) ----
            if (sync && dt > 0)
            {
                bool wet = false; for (int i = 0; i < ci; i++) if (_contacts[i].Depth > 0) { wet = true; break; }
                bool vent = st.Vent[0].On || st.Vent[1].On;
                if ((wet && !st.WasWet && st.Vy < 0) || (!vent && st.WasVent)) st.ReT = H.ReentryTime;
                st.WasWet = wet; st.WasVent = vent;
                st.ReT = Math.Max(0, st.ReT - dt);
            }

            // ---- sails ----
            double tws = Ctl.Tws * KT, shiftR = 0;
            if (Ctl.Gust > 0 || Ctl.Shift > 0)
            {
                if (st.Wind == null || !(st.WindSeed == Ctl.WindSeed)) { st.Wind = new WindField(WindField.SeedFrom(Ctl.WindSeed)); st.WindSeed = Ctl.WindSeed; }
                st.Wind.Sample(st.Px, st.Pz, st.T, tws, out double wn, out double wsh);
                tws *= 1 + Ctl.Gust * wn; shiftR = Ctl.Shift * D2R * wsh;
                st.WindN = wn;
            }
            else st.WindN = 0;
            st.TwsNow = tws; st.ShiftNow = shiftR;
            double twa = Ctl.Twa * D2R;
            double twaS = dyn ? WrapPi(st.Psi + Math.PI / 2 + shiftR) : twa * st.TackSide;
            _fx = tws * Math.Cos(twaS) + st.U; _fz = tws * Math.Sin(twaS) + st.W;
            double aws = Hypot(_fx, _fz);
            double awa = Math.Atan2(_fz, _fx);
            double awaAbs = Math.Abs(awa);
            _lee = -Sign(OrElse(awa, 1));
            double qa = 0.5 * RHO_AIR * aws * aws;
            double heelCos = Math.Max(0.2, Math.Cos(st.Ph));
            double heelLee = st.Ph * _lee * R2D;
            if (dt > 0)
            {
                double heelRate = st.P * _lee * R2D;
                double e0 = Lerp(H.AutoEaseDispDeg ?? H.AutoEaseStartDeg, H.AutoEaseStartDeg, Clamp(flightPrev, 0, 1));
                bool easeOn = Ctl.AutoEase != AutoEase.Off, late = Ctl.AutoEase == AutoEase.Late;
                double e1 = e0 + (late ? H.EaseLateDeg : 0), kg = late ? H.EaseLateGain : 1;
                st.EaseI = easeOn ? Clamp(OrElse(st.EaseI, 0) + dt * 3.0 * kg * (heelLee - e1), 0, 40) : 0;
                double target = easeOn ? Clamp(kg * ((heelLee - e1) * 2.0 + heelRate * H.EaseRateK) + st.EaseI, 0, 55) * D2R : 0;
                st.Ease += (target - st.Ease) * (1 - Math.Exp(-dt / 0.30));
            }
            var SP = Boat.Rig.Polar ?? SAIL_SOFT;
            double dMain, dJib;
            if (Boat.Rig.Trim == SailTrim.Awa)
            {
                // foiling classes trim to an angle of attack; the sheet sets how hard (100 = 0.95 of the polar's peak)
                dMain = Clamp(awaAbs - SP.AlphaPeak * (0.95 * Clamp(Ctl.MainSheet, 0, 100) / 100), 2 * D2R, 82 * D2R);
                dJib = Clamp(awaAbs - SP.AlphaPeak * (0.95 * Clamp(Ctl.JibSheet, 0, 100) / 100) + 1 * D2R, 2 * D2R, 80 * D2R);
            }
            else
            {
                dMain = Math.Min(SheetToAngle(Ctl.MainSheet) + st.Ease, 82 * D2R);
                dJib = Math.Min(SheetToAngle(Ctl.JibSheet) + 3 * D2R + st.Ease * 0.4, 80 * D2R);
            }
            SailCoeffs(awaAbs - dMain, SP, out double mainCL, out _, out double mainLuff);
            SailCoeffs(awaAbs - dJib, SP, out double jibCL, out _, out double jibLuff);
            double furl = Clamp(Ctl.JibFurl, 0, 1);
            _drive = 0; _sideF = 0;
            double twistK = 1 - H.TwistCE * Clamp(st.Ease / (40 * D2R), 0, 1);
            double wingDp = Boat.Rig.Trim == SailTrim.Awa ? Clamp(1 - st.Ease / ((Boat.Rig.DepowerDeg ?? 35) * D2R), 0.1, 1) : 1;
            SailForce(dMain, Boat.Rig.MainArea, Boat.Rig.MainCE, _lee, dyn, twistK, wingDp, heelCos, SP);
            if (furl > 0.02) SailForce(dJib, Boat.Rig.JibArea * furl, Boat.Rig.JibCE, dyn ? -st.JibTack : _lee, dyn, twistK, wingDp, heelCos, SP);
            // windage of platform / crew along the apparent wind
            {
                double Fw = qa * H.PlatformCdA;
                ApplyAt(ToLevel(new V3(0, 1.0, 0)), new V3(-Fw * Math.Cos(awa), 0, -Fw * Math.Sin(awa)));
            }

            // ---- integrate (semi-implicit Euler) ----
            double crewLever = Math.Abs(st.Crew.z);
            double Iroll = mass.Iroll + mass.Crew * crewLever * crewLever * 0.8;
            double Ipitch = mass.Ipitch;
            if (dt > 0 && !st.Capsized)
            {
                // Kirchhoff form with per-axis added masses: mx·u̇ = Fx − mz·r·w, mz·ẇ = Fz + mx·r·u (Munk yaw moment left out)
                double mx = m * 1.05, mz = m * 1.6;
                double rw = dyn ? mz * st.R * st.W : 0, ru = dyn ? mx * st.R * st.U : 0;
                st.U += ((_F.x - rw) / mx) * dt;
                st.Vy += (_F.y / (m * 1.15)) * dt;
                st.W += ((_F.z + ru) / mz) * dt;
                double Mturn = dyn ? 0 : H.TurnHeelGain * m * st.U * OrElse(st.R, 0) * st.CgB.y;
                st.P += ((_M.x + Mturn) / Iroll) * dt;
                st.Q += (_M.z / Ipitch) * dt;
                if (st.ReT > 0) { st.Vy *= Math.Exp(-H.ReentryHeaveDamp * dt); st.Q *= Math.Exp(-H.ReentryPitchDamp * dt); }
                st.U = dyn ? Math.Max(st.U, -3) : Math.Max(st.U, 0);   // dynamic: she can be blown backwards in irons
                st.Yc += st.Vy * dt;
                st.Ph += st.P * dt;
                st.Th += st.Q * dt;
                if (dyn)
                {
                    st.R += (_M.y / mass.YawInertia) * dt;
                    st.Psi = WrapPi(st.Psi + st.R * dt);
                    // the crew and boards follow the wind: once it is clearly (5°) on the other side they cross over
                    double wdir = st.Psi + Math.PI / 2 + OrElse(st.ShiftNow, 0);
                    double sw = Math.Sin(wdir);
                    if (st.TackSide * sw < -0.087) { st.TackSide = -st.TackSide; st.TackT = 0; }
                    // the jib is held aback until the bow is jibHoldDeg past the wind (upwind)
                    if (Math.Abs(WrapPi(wdir)) > Math.PI / 2 || st.JibTack * sw < -Math.Sin((Ctl.JibHold ?? H.JibHoldDeg) * D2R)) st.JibTack = st.TackSide;
                    if (Ctl.Helm == HelmMode.Rudder)
                    {
                        st.TackCmd = st.TackSide;
                        st.PsiTarget = st.Psi;
                        Ctl.Twa = Math.Abs(WrapPi(wdir)) * R2D;   // the TWA she is actually sailing (UI, auto-trim)
                    }
                }
                else
                {
                    double dpsi = WrapPi(st.PsiTarget - st.Psi);
                    double yr = H.YawRateMax * dt, dps = Clamp(dpsi, -yr, yr);
                    st.Psi += dps; st.R = dps / dt;
                }
                double cps = Math.Cos(st.Psi), sps = Math.Sin(st.Psi);
                st.Px += (st.U * cps + st.W * sps) * dt;
                st.Pz += (-st.U * sps + st.W * cps) * dt;
                st.T += dt;
                if (Math.Abs(st.Ph) > 70 * D2R) st.Capsized = true;
            }

            // ---- diagnostics ----
            double oY = st.Yc - V3.Rot(st.CgB, Math.Cos(st.Th), Math.Sin(st.Th), Math.Cos(st.Ph), Math.Sin(st.Ph)).y;
            double minHullDepth = double.NegativeInfinity;
            for (int i = 0; i < ci; i++) minHullDepth = Math.Max(minHullDepth, _contacts[i].Depth);
            var o = Out;
            o.T = st.T; o.Ride = oY; o.U = st.U; o.W = st.W; o.Pitch = st.Th; o.Roll = st.Ph; o.Heading = st.Psi; o.Px = st.Px; o.Pz = st.Pz;
            o.SpeedKt = st.U / KT; o.LeewayDeg = Math.Atan2(-st.W * st.TackSide, Math.Max(st.U, 0.1)) * R2D;
            o.LiftVert = _liftVert; o.LiftMain = _liftMain; o.LiftRudder = _liftRudder;
            o.LiftSide[0] = _liftSide[0]; o.LiftSide[1] = _liftSide[1]; o.WetSide[0] = _wetSide[0]; o.WetSide[1] = _wetSide[1];
            o.Cant[0] = st.Cant != null ? st.Cant[0] : 0; o.Cant[1] = st.Cant != null ? st.Cant[1] : 0;
            o.PlaneLift = planeLift; o.RideTarget = rideTarget; o.LiftPct = (_liftVert / (m * G)) * 100; o.Buoy = buoy; o.WaveDrag = waveDrag;
            o.FoilDrag = _foilDrag; o.Drive = _drive; o.SideF = _sideF;
            o.Aws = aws; o.Awa = awa; o.Tws = tws; o.MainAngle = dMain * _lee; o.JibAngle = dJib * _lee; o.Ease = st.Ease;
            o.MainLuff = mainLuff; o.JibLuff = jibLuff;
            o.MainLoad = Clamp(mainCL / SP.ClMax, 0, 1); o.JibLoad = Clamp(jibCL / SP.ClMax, 0, 1);
            o.JibFurl = furl;
            o.Ventilating[0] = st.Vent[0].On; o.Ventilating[1] = st.Vent[1].On;
            o.VentRudder[0] = st.VentRud[0].On; o.VentRudder[1] = st.VentRud[1].On;
            o.Contacts = _contacts;
            o.Flight = Clamp(-minHullDepth / (0.02 * hull.Length), 0, 1); o.HullDepthMax = minHullDepth;
            o.CrewX = st.Crew.x; o.CrewY = st.Crew.y; o.CrewSide = st.TackSide; o.CrewMode = Ctl.CrewMode; o.CrewLever = st.Crew.lever;
            o.WindKt = st.TwsNow / KT; o.WindShiftDeg = st.ShiftNow * R2D; o.Puff = st.WindN;
            o.RudderDeg = st.Delta * R2D; o.YawRate = st.R; o.TwaTrue = Math.Abs(twaS) * R2D; o.Myaw = _M.y;
            o.VentK[0] = st.Vent[0].K; o.VentK[1] = st.Vent[1].K;
            o.Capsized = st.Capsized; o.Foil = Ctl.Foil; o.BoatClass = Boat.Id; o.Flap = st.Flap; o.CantUp = OrElse(st.CantUp, 0); o.Fr = Fr; o.Rake = st.RakeUsed;
            o.AutoRake = Ctl.AutoRake && Ctl.Foil != FoilType.T && Ctl.Foil != FoilType.N;
            _outValid = true;
            return o;
        }

        static double SheetToAngle(double s) => (4 + (1 - s / 100) * 76) * D2R;

        void RampVent(VentState v, double dt)
        {
            if (dt > 0) v.K += ((v.On ? 1 : 0) - v.K) * (1 - Math.Exp(-dt / (v.On ? Boat.Hydro.VentOnTau : Boat.Hydro.VentOffTau)));
        }

        // ls: the side the sail lies on (+1 stbd / −1 port), normally the leeward side. A backed jib (held on its old side as
        // the bow crosses the wind) has the wind on its wrong face: flat-plate force that pushes the bow onto the new tack.
        void SailForce(double sheetAng, double area, V3 ce, double ls, bool dyn, double twistK, double wingDp, double heelCos, SailPolar SP)
        {
            var st = St;
            area *= wingDp;
            var ceL = ToLevel(new V3(ce.x - (dyn ? OrElse(Boat.Rig.CeAftX, 0) : 0), ce.y * twistK, ce.z));
            // apparent wind at the CE: roll rate swings the rig sideways (aerodynamic roll damping)
            double fzc = _fz + st.P * (ceL.y - _cgPos.y);
            double awsC = OrElse(Hypot(_fx, fzc), 1e-6), awaS = Math.Atan2(fzc, _fx);
            double aoa = -ls * awaS - sheetAng;
            double CL, CD;
            if (aoa > -0.1 || ls == _lee) SailCoeffs(aoa, SP, out CL, out CD, out _);
            else
            {
                double a = Math.Min(-aoa, Math.PI / 2), sa = Math.Sin(a);
                CL = -1.2 * sa * Math.Cos(a); CD = SP.Cd0 + 1.2 * (sa * sa);   // backed: flat plate
            }
            double qc = 0.5 * RHO_AIR * awsC * awsC;
            double L = qc * area * CL * heelCos, D = qc * area * CD * heelCos * (Boat.Rig.CdK ?? 1);
            // drag along the apparent wind, lift square to it, turned toward the sail's side
            double wx = -_fx / awsC, wz = -fzc / awsC;
            double px = ls * wz, pz = -ls * wx;
            double fxs = D * wx + L * px;
            double fzs = D * wz + L * pz;
            _drive += fxs; _sideF += fzs * _lee;
            ApplyAt(ceL, new V3(fxs, -fzs * Math.Sin(st.Ph), fzs));
        }

        void DoSeg(FoilSegment s, bool hasRideCtl)
        {
            var st = St; var H = Boat.Hydro;
            var aL = ToLevel(s.A);
            var bL = ToLevel(s.B);
            double ta = 0, tb = 1;   // immersed parameter range
            double sa = Surf(aL), sb = Surf(bL);
            double ya = aL.y - sa, yb = bL.y - sb;   // heights above the local wave surface
            if (ya >= 0 && yb >= 0) return;
            if (ya < 0 && yb >= 0) { tb = ya / (ya - yb); Out.Piercings.Add(new Piercing { Local = s.A + (s.B - s.A) * tb, Seg = s }); }
            else if (ya >= 0 && yb < 0) { ta = ya / (ya - yb); Out.Piercings.Add(new Piercing { Local = s.A + (s.B - s.A) * ta, Seg = s }); }
            var pa = s.A + (s.B - s.A) * ta; var pb = s.A + (s.B - s.A) * tb;
            var mid = (pa + pb) * 0.5;
            var midL = ToLevel(mid);
            double area = (pb - pa).Length * s.Chord;
            if (area < 1e-5) return;
            var vB = V3.RotT(RelVel(midL), _cth, _sth, _cph, _sph);   // boat-frame velocity of the section through the water
            double ux = vB.x;
            if (ux < 0.2)
            {
                // reverse / very slow flow: no lift, flat-plate drag. A turned rudder blade presents its turned face.
                var nn = s.Rudder && !s.Elevator ? new V3(-Math.Sin(st.Delta) * s.N.z, s.N.y, Math.Cos(st.Delta) * s.N.z) : s.N;
                double vn = V3.Dot(vB, nn), k = 0.5 * RHO_WATER * area, cx = H.ReverseCd;
                var fBr = new V3(-k * cx * vB.x * Math.Abs(vB.x) - k * 1.1 * vn * Math.Abs(vn) * nn.x, -k * 1.1 * vn * Math.Abs(vn) * nn.y, -k * 1.1 * vn * Math.Abs(vn) * nn.z);
                var fLr = V3.Rot(fBr, _cth, _sth, _cph, _sph);
                ApplyAt(midL, fLr); _foilDrag += -fLr.x;
                return;
            }
            double wn = -V3.Dot(vB, s.N);   // water velocity along the normal
            double incidence;
            if (!s.Rudder) incidence = _rakeRad * s.N.y + (s.Flap ? st.Flap + st.FlapRoll * s.RollSgn : 0);
            else if (s.Elevator) incidence = Boat.Rudder.ElevatorRake + st.Elev;
            else incidence = st.Delta * s.N.z;   // rudder blade: the tiller angle
            double alpha = incidence + Math.Atan2(wn, ux);
            double slope = s.IsWing ? H.WingSlope : H.StrutSlope;
            double stall = H.StallDeg * D2R;
            double CL = (s.IsWing && !s.Rudder ? OrElse(H.WingCL0, 0) * s.N.y : 0) + slope * alpha;
            if (Math.Abs(alpha) > stall) CL = slope * stall * Sign(alpha) * Math.Max(0.55, 1 - (Math.Abs(alpha) - stall) * 3);
            // depth effects
            double sm = sa + (sb - sa) * (ta + tb) / 2;
            double depthMid = sm - midL.y;
            double depthTop = -Math.Max(ya + (yb - ya) * ta, ya + (yb - ya) * tb);
            double fac = 1 - 0.35 * Math.Exp(-Math.Max(0, depthMid) / (s.Chord * 1.2));   // free-surface loss
            // ventilation
            if (s.IsWing && !s.Rudder)
            {
                var v = st.Vent[s.Side];
                if (s.Flat)
                {
                    double enter = Ctl.Foil == FoilType.T || hasRideCtl ? H.VentEnterDepth * s.Chord : 0.005;
                    if (depthTop < enter) { if (!v.On) { v.On = true; v.T = 0; v.Kind = VentKind.Flat; } }
                    fac *= 1 - (1 - H.VentLiftFactor) * v.K;
                }
                else if (ta > 0 || tb < 1)
                {
                    if (Math.Abs(alpha) > H.PierceVentAlphaDeg * D2R) { if (!v.On) { v.On = true; v.T = 0; v.Kind = VentKind.Pierce; } }
                    if (v.On && v.Kind == VentKind.Pierce) v.Alpha = Math.Max(v.Alpha, Math.Abs(alpha));
                    fac *= 1 - 0.55 * v.K;
                }
                if (v.On) _ventNow[s.Side] = true;
            }
            if (s.Rudder && s.Elevator)
            {
                var v = st.VentRud[s.Side];
                if (depthTop < H.VentEnterDepth * s.Chord) { if (!v.On) { v.On = true; v.T = 0; } }
                fac *= 1 - (1 - H.VentLiftFactor) * v.K;
            }
            CL *= fac;
            double q = 0.5 * RHO_WATER * (ux * ux + wn * wn);
            double CD = H.Cd0 + H.KInduced * CL * CL + (fac < 0.5 ? 0.03 : 0);
            if (s.Rudder && !s.Elevator && Math.Abs(alpha) > stall)
            {
                double sA = Math.Sin(Math.Abs(alpha)), sS = Math.Sin(stall);
                CD += H.RudderStallCd * (sA * sA - sS * sS);
            }
            // lift ⟂ to the local flow, in the plane of n and x
            var flowDir = new V3(-ux + s.N.x * wn, s.N.y * wn, s.N.z * wn).Normalized;
            var liftDir = (s.N - flowDir * V3.Dot(s.N, flowDir)).Normalized;
            var fB = liftDir * (q * area * CL) + flowDir * (q * area * CD);
            var fL = V3.Rot(fB, _cth, _sth, _cph, _sph);
            ApplyAt(midL, fL);
            if (s.IsWing) { _liftVert += fL.y; if (s.Rudder) _liftRudder += fL.y; else _liftMain += fL.y; }
            if (!s.Rudder) { _liftSide[s.Side] += fL.y; _wetSide[s.Side] += area; }
            _foilDrag += -fL.x;
        }

        // shallowest point of the flat wing on this side, below the local surface
        double FoilTopDepth(int side)
        {
            double d = double.PositiveInfinity;
            foreach (var s in _segsMain)
            {
                if (s.Side != side || !s.Flat) continue;
                var aL = ToLevel(s.A); d = Math.Min(d, Surf(aL) - aL.y);
                var bL = ToLevel(s.B); d = Math.Min(d, Surf(bL) - bL.y);
            }
            return d;
        }

        /// <summary>Advance by real time dt using the fixed 120 Hz step (deterministic). onStep runs after every fixed step.</summary>
        public SimOutput Advance(double dt, Action<SimOutput, double> onStep = null)
        {
            const double h = 1.0 / Hz;
            St.Accum += Math.Min(dt, 0.1);
            int n = 0;
            while (St.Accum >= h && n < 24) { Step(h); onStep?.Invoke(Out, h); St.Accum -= h; n++; }
            return Out;
        }
    }
}
