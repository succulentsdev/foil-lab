// PhysicsGatesTests.cs — tests/_physics_gates.mjs ported gate for gate (same scenarios, same thresholds, same rounding).
// Every case runs 25–120 s at the fixed 120 Hz step, so the whole suite takes a while in the Editor.
// The shoreline-autopilot gate needs course.js and the terrain's distance-to-shore field; it arrives with that port.
using System;
using System.Collections.Generic;
using System.Linq;
using FoilLab.Sim;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class PhysicsGatesTests
    {
        const double H = 1.0 / 120, KT = SimMath.KT, R2D = SimMath.R2D;
        static bool InR(double v, double a, double b) => v >= a && v <= b;
        static double JsRound(double v) { double c = Math.Ceiling(v); if (c - 0.5 > v) c -= 1.0; return c; }
        static double R2(double x) => JsRound(x * 100) / 100;
        static double Mean(List<double> a) { double s = 0; foreach (var x in a) s += x; return s / Math.Max(1, a.Count); }   // left-to-right, as JS reduce

        // ---------------------------------------------------------------- shared scenario helpers
        static SimControls H14(FoilType f) => new SimControls { Tws = 15, Twa = 100, MainSheet = 78, JibSheet = 78, CrewMode = CrewMode.Trapeze, CrewX = -1, AutoRake = true, Rake = 4.0, Foil = f };
        static SimControls With(SimControls c, Action<SimControls> f) { f(c); return c; }

        /// <summary>createSim(ctl) + reset({...ctl, u0}): initialU0 is the u0 the JS ctl object itself carried (createSim's own reset).</summary>
        static FoilSim Make(string boat, SimControls c, double u0, double? initialU0 = null, IWaveField waves = null)
        {
            var sim = new FoilSim(boat, c, waves, new ResetOptions { U0 = initialU0 });
            sim.Reset(new ResetOptions { Controls = ControlPatch.From(c), U0 = u0 });
            return sim;
        }

        sealed class Stats
        {
            public bool Capsized; public double Ride, RideMin, RideMax, Kt, Pitch, Heel, HeelMax, Leeway, Flight, Vent, LwShare, WwWet, PlaneLift, Rake;
            public int Onsets; public double[] Cant; public FoilSim Sim;
            public override string ToString() => Capsized ? "CAPSIZED" :
                $"ride {Ride} [{RideMin}, {RideMax}] kt {Kt} pitch {Pitch} heel {Heel} (max {HeelMax}) leeway {Leeway} flight {Flight} vent {Vent} onsets {Onsets} lwShare {LwShare} wwWet {WwWet} planeLift {PlaneLift} rake {Rake} cant [{string.Join(", ", Cant)}]";
        }

        // steady run: settle T s, stats over the last `tail` s
        static Stats Run(string boat, SimControls ctl, double u0 = 3, double? initialU0 = null, double T = 30, double tail = 8, bool waves = false, Action<FoilSim, SimOutput, double> onStep = null)
        {
            WaveModel w = null;
            if (waves) { w = new WaveModel(WaveSpectrum.Gerstner4); w.SetMode(WaveMode.Chop); }
            var sim = Make(boat, ctl, u0, initialU0, w);
            int N = (int)Math.Round(T / H), nT = (int)Math.Round(tail / H);
            var ride = new List<double>(); var kt = new List<double>(); var pitch = new List<double>(); var heel = new List<double>(); var lee = new List<double>();
            var flight = new List<double>(); var lwShare = new List<double>(); var wwWet = new List<double>(); var planeLift = new List<double>();
            int vent = 0, onsets = 0; bool vPrev = false;
            for (int i = 0; i < N; i++)
            {
                w?.Update(H, ctl.Tws * KT, -Math.PI / 2);
                var o = sim.Step(H);
                onStep?.Invoke(sim, o, i * H);
                if (o.Capsized) return new Stats { Capsized = true, Sim = sim };
                if (i >= N - nT)
                {
                    int ww = o.CrewSide > 0 ? 1 : 0, lw = 1 - ww;
                    ride.Add(o.Ride); kt.Add(o.SpeedKt); pitch.Add(o.Pitch * R2D);
                    heel.Add(-o.Roll * o.CrewSide * R2D);
                    lee.Add(o.LeewayDeg); flight.Add(o.Flight); planeLift.Add(o.PlaneLift);
                    double tot = o.LiftSide[0] + o.LiftSide[1];
                    lwShare.Add(tot > 1 ? o.LiftSide[lw] / tot : 0);
                    wwWet.Add(o.WetSide[ww]);
                    bool v = o.Ventilating[0] || o.Ventilating[1];
                    if (v) vent++; if (v && !vPrev) onsets++; vPrev = v;
                }
            }
            return new Stats
            {
                Ride = R2(Mean(ride)), RideMin = R2(ride.Min()), RideMax = R2(ride.Max()), Kt = R2(Mean(kt)), Pitch = R2(Mean(pitch)),
                Heel = R2(Mean(heel)), HeelMax = R2(heel.Max()), Leeway = R2(Mean(lee)), Flight = R2(Mean(flight)), Vent = R2((double)vent / nT), Onsets = onsets,
                LwShare = R2(Mean(lwShare)), WwWet = R2(wwWet.Max()), PlaneLift = JsRound(Mean(planeLift)), Rake = R2(sim.Out.Rake),
                Cant = sim.Out.Cant.Select(R2).ToArray(), Sim = sim,
            };
        }

        // ---------------------------------------------------------------- Hobie 14
        [Test]
        public void H14_J_Reach()
        {
            var J = Run("hobie", H14(FoilType.J));
            Assert.IsTrue(!J.Capsized && InR(J.Ride, 0.35, 0.50) && InR(J.Kt, 15, 18.5) && InR(J.Pitch, 1.0, 2.3) && J.LwShare > 0.55 && J.Vent == 0,
                "H14 J 15kt/100: ride 0.35–0.50, 15–18.5 kt, pitch 1.0–2.3°, leeward > 55 %, no steady vent: " + J);
        }

        [Test]
        public void H14_Z_Reach()
        {
            var Z = Run("hobie", H14(FoilType.Z));
            Assert.IsTrue(!Z.Capsized && InR(Z.Ride, 0.35, 0.50) && InR(Z.Kt, 15, 18.5) && InR(Z.Pitch, 1.0, 2.3) && Math.Abs(Z.Leeway) < 2.5,
                "H14 Z 15kt/100: ride 0.35–0.50, 15–18.5 kt, pitch 1.0–2.3°, leeway < 2.5°: " + Z);
        }

        [Test]
        public void H14_T_Porpoises()
        {
            var T = Run("hobie", With(H14(FoilType.T), c => { c.AutoRake = false; c.Rake = 4.0; }));
            Assert.IsTrue(!T.Capsized && T.RideMax - T.RideMin > 0.25 && T.Onsets >= 2, "H14 T fixed rake: porpoises (ride swing > 0.25 m, cyclic ventilation): " + T);
        }

        [Test]
        public void H14_J_SpeedSweep()
        {
            var sweep = new[] { 12.0, 15, 18, 20 }.Select(tws => Run("hobie", With(H14(FoilType.J), c => c.Tws = tws))).ToArray();
            var kts = sweep.Select(o => o.Capsized ? double.NaN : o.Kt).ToArray();
            bool ok = true;
            for (int i = 0; i < kts.Length; i++) ok &= !double.IsNaN(kts[i]) && (i == 0 || kts[i] > kts[i - 1] + 0.2);
            Assert.IsTrue(ok && kts[3] > 16.5, "H14 J speed rises 12→15→18→20 kt TWS, no 14.3 kt plateau, no capsize: kt " + string.Join(" / ", kts));
        }

        [Test]
        public void H14_Gust()
        {
            double hMax = 0;
            var g = Run("hobie", H14(FoilType.Z), T: 40, tail: 14, onStep: (sim, o, t) =>
            {
                if (t > 26 && t < 32) sim.SetControls(new ControlPatch { Tws = 21 }); else if (t >= 32) sim.SetControls(new ControlPatch { Tws = 15 });
                if (t > 26) hMax = Math.Max(hMax, -o.Roll * o.CrewSide * R2D);
            });
            Assert.IsTrue(!g.Capsized && InR(hMax, 8, 14), $"H14 gust 15→21 kt: heels dynamically (peak 8–14°), no capsize: peak heel {R2(hMax)} {g}");
        }

        [TestCase(FoilType.J)]
        [TestCase(FoilType.Z)]
        [TestCase(FoilType.T)]
        public void H14_TakeoffDemo(FoilType foil)
        {
            var sim = new FoilSim("hobie", new SimControls { Foil = foil });
            double? lift = null;
            var demo = new TakeoffDemo(sim);
            demo.OnStage = s => { if (s.Index == 2) lift = demo.Time; };
            sim.SetControls(new ControlPatch { Foil = foil }); demo.Start();
            double t = 0;
            while (demo.Playing && t < 60) { sim.Step(H); demo.Tick(sim.Out, H); t += H; if (sim.Out.Capsized) break; }
            Assert.IsTrue(lift != null && InR(lift.Value, 10, 22) && !sim.Out.Capsized, $"H14 {foil} takeoff demo lifts off in 10–22 s: liftoff {(lift == null ? "none" : R2(lift.Value) + " s")}");
        }

        [Test, Ignore("Needs course.js (shoreline autopilot) and the terrain shore field: ported with the course in a later phase")]
        public void H14_ShorelineAutopilot() { }

        // ---------------------------------------------------------------- ILCA
        static SimControls IlcaTrim(double tws, double twa, double crewX)
        {
            TrimSchedule.TrimFor(twa, out double m, out double j);
            return new SimControls { Foil = FoilType.J, Tws = tws, Twa = twa, MainSheet = m, JibSheet = j, CrewMode = CrewMode.Trapeze, CrewX = crewX };
        }

        [Test]
        public void Ilca_NeverFoils()
        {
            var runs = new[] { 8.0, 12, 15, 18 }.Select(tws => Run("ilca", IlcaTrim(tws, 100, -0.6))).ToArray();
            Assert.IsTrue(runs.All(o => !o.Capsized && o.Flight == 0 && o.Ride < 0.05),
                "ILCA never foils (flight 0, no foil lift) at 8/12/15/18 kt: " + string.Join(" | ", runs.Select(o => o.Capsized ? "CAP" : $"{o.Kt}kt ride {o.Ride}")));
        }

        [Test]
        public void Ilca_Upwind()
        {
            var u = Run("ilca", new SimControls { Foil = FoilType.J, Tws = 12, Twa = 45, MainSheet = 92, JibSheet = 0, CrewMode = CrewMode.Trapeze, CrewX = -0.3 });
            Assert.IsTrue(!u.Capsized && InR(u.Kt, 4.5, 5.8) && InR(u.Heel, 10, 18), "ILCA upwind 45°/12 kt: 4.5–5.8 kt, heel 10–18°: " + u);
        }

        [Test]
        public void Ilca_BroadReach()
        {
            var r = Run("ilca", IlcaTrim(16, 120, -1));
            Assert.IsTrue(!r.Capsized && InR(r.Kt, 9, 13) && InR(r.Pitch, 2, 5) && r.PlaneLift > 0, "ILCA broad reach 120°/16 kt: planes at 9–13 kt, pitch +2–5°, no capsize: " + r);
        }

        // ---------------------------------------------------------------- AC50 / AC75
        static SimControls AC(double tws, double twa = 100) => new SimControls { Foil = FoilType.J, Twa = twa, MainSheet = 80, JibSheet = 80, CrewMode = CrewMode.Trapeze, CrewX = -0.3, AutoRake = true, Rake = 4.0, Tws = tws };
        static readonly Dictionary<string, (double[] kt, double[] ride, double[] pitch, double[] heel, double[] up, double upTwa)> ACG = new Dictionary<string, (double[], double[], double[], double[], double[], double)>
        {
            ["ac50"] = (new[] { 34.0, 42 }, new[] { 1.1, 1.45 }, new[] { 0.0, 2 }, new[] { -3.0, 6 }, new[] { 26.0, 33 }, 48),
            ["ac75"] = (new[] { 38.0, 48 }, new[] { 1.25, 1.65 }, new[] { 0.0, 2 }, new[] { -4.0, 4 }, new[] { 30.0, 37 }, 45),
        };

        [TestCase("ac50")] [TestCase("ac75")]
        public void AC_Reach(string id)
        {
            var g = ACG[id];
            var r = Run(id, AC(15), u0: 6, initialU0: 6, T: 40);
            Assert.IsTrue(!r.Capsized && InR(r.Kt, g.kt[0], g.kt[1]) && InR(r.Ride, g.ride[0], g.ride[1]) && InR(r.Pitch, g.pitch[0], g.pitch[1]) && InR(r.Heel, g.heel[0], g.heel[1]) && r.WwWet == 0,
                $"{id} 15kt/100: kt/ride/pitch/heel in band, windward board dry: {r}");
        }

        [TestCase("ac50")] [TestCase("ac75")]
        public void AC_Upwind(string id)
        {
            var g = ACG[id];
            var up = Run(id, AC(15, g.upTwa), u0: 14, initialU0: 14, T: 40);   // bears up from a foiling start
            Assert.IsTrue(!up.Capsized && up.Flight > 0.99 && InR(up.Kt, g.up[0], g.up[1]), $"{id} upwind {g.upTwa}°/15 kt: foils at {g.up[0]}–{g.up[1]} kt: {up}");
        }

        [TestCase("ac50")] [TestCase("ac75")]
        public void AC_LightAndStrong(string id)
        {
            var lo = new[] { 10.0, 18 }.Select(tws => Run(id, AC(tws), u0: 12, initialU0: 12, T: 40)).ToArray();
            Assert.IsTrue(lo.All(o => !o.Capsized && o.Flight > 0.99 && o.WwWet == 0),
                $"{id} 10 / 18 kt TWS reach: flies, windward board dry, no capsize: " + string.Join(" | ", lo.Select(o => o.Capsized ? "CAP" : $"{o.Kt}kt ride {o.Ride} heel {o.Heel}")));
        }

        [TestCase("ac50")] [TestCase("ac75")]
        public void AC_WaveCoupled(string id)
        {
            var wv = Run(id, AC(15), u0: 6, initialU0: 6, T: 40, waves: true);
            Assert.IsTrue(!wv.Capsized && wv.Flight > 0.95, $"{id} wave-coupled 15 kt chop: flies, no capsize: {wv}");
        }

        [TestCase("ac50")] [TestCase("ac75")]
        public void AC_Boards(string id)
        {
            var sim = Make(id, AC(15), 1, initialU0: 6);
            var slow = sim.Out.Cant.ToArray();
            for (int i = 0; i < 40 / H; i++) sim.Step(H);
            var flying = sim.Out.Cant.ToArray();
            int side0 = sim.St.TackSide;
            sim.SetTackSide(-side0);
            for (int i = 0; i < 30 / H && sim.St.TackSide == side0; i++) sim.Step(H);
            var inTack = new double[2];
            for (int i = 0; i < 2.2 / H; i++) { sim.Step(H); if (i * H > 1.6 && i * H < 1.7) inTack = sim.Out.Cant.ToArray(); }
            for (int i = 0; i < 12 / H; i++) sim.Step(H);
            var after = sim.Out.Cant.ToArray(); int ww = sim.St.TackSide > 0 ? 1 : 0;
            Assert.IsTrue(slow[0] == 0 && slow[1] == 0 && flying.Max() > 0.99 && inTack.Max() < 0.6 && after[ww] > 0.99 && after[1 - ww] == 0 && !sim.Out.Capsized,
                $"{id} boards: both down slow, windward up flying, both down in the tack, new windward up after: slow [{string.Join(", ", slow)}] flying [{string.Join(", ", flying.Select(R2))}] inTack [{string.Join(", ", inTack.Select(R2))}] after [{string.Join(", ", after.Select(R2))}]");
        }

        // ---------------------------------------------------------------- dynamic yaw
        static FoilSim FlyH()
        {
            var c = H14(FoilType.J); var sim = Make("hobie", c, 3);
            for (int i = 0; i < 30 / H; i++) sim.Step(H);
            return sim;
        }

        [Test]
        public void ClassicYawUnchanged()
        {
            var C = Run("hobie", With(H14(FoilType.J), c => c.Yaw = YawMode.Classic));
            Assert.IsTrue(!C.Capsized && InR(C.Kt, 16, 17.2) && InR(C.Ride, 0.35, 0.50), "H14 J classic yaw still matches the old steady state: 16–17.2 kt, ride 0.35–0.50: " + C);
        }

        struct TurnR { public double? tR; public double over, lee; public bool cap; }
        static TurnR Turn(string boat, double from, double to, double u0)
        {
            var c = boat == "hobie" ? H14(FoilType.J) : new SimControls { AutoRake = true };
            c.Foil = FoilType.J; c.Tws = 15; c.Twa = from;
            var sim = Make(boat, c, u0);
            for (int i = 0; i < 30 / H; i++) sim.Step(H);
            sim.SetControls(new ControlPatch { Twa = to });
            double? tR = null; double peak = from, lee = 0;
            for (int i = 0; i < 12 / H; i++)
            {
                var o = sim.Step(H);
                if (tR == null && Math.Abs(o.TwaTrue - to) < 2) tR = i * H;
                peak = to > from ? Math.Max(peak, o.TwaTrue) : Math.Min(peak, o.TwaTrue);
                lee = Math.Max(lee, Math.Abs(o.LeewayDeg));
            }
            return new TurnR { tR = tR, over = Math.Abs(peak - to), lee = lee, cap = sim.Out.Capsized };
        }

        [Test]
        public void Turns()
        {
            var tH = new[] { Turn("hobie", 100, 60, 3), Turn("hobie", 60, 100, 3) };
            var tA = new[] { Turn("ac75", 100, 60, 12), Turn("ac75", 60, 100, 12) };
            bool ok = tH.All(r => r.tR != null && InR(r.tR.Value, 1.5, 4) && r.over < 5 && r.lee < 18 && !r.cap)
                   && tA.All(r => r.tR != null && InR(r.tR.Value, 2.5, 6) && r.over < 5 && r.lee < 18 && !r.cap);
            Assert.IsTrue(ok, "Turns: 40° in 1.5–4 s (H14) / 2.5–6 s (AC75), overshoot < 5°, peak leeway < 18°, no capsize: "
                + string.Join(" ", tH.Concat(tA).Select(r => $"(t {(r.tR.HasValue ? R2(r.tR.Value).ToString() : "null")}, over {R2(r.over)}, lee {R2(r.lee)})")));
        }

        [Test]
        public void HelmBalance()
        {
            var bal = new List<string>(); bool ok = true;
            foreach (var boat in new[] { "hobie", "ac50", "ac75" })
            {
                var c = boat == "hobie" ? H14(FoilType.J) : new SimControls { AutoRake = true };
                c.Foil = FoilType.J; c.Tws = 15;
                var sim = Make(boat, c, 1);
                double mx = 0; double? disp = null;
                for (int i = 0; i < 40 / H; i++)
                {
                    var o = sim.Step(H);
                    if (i * H > 3) mx = Math.Max(mx, Math.Abs(o.RudderDeg));
                    if (disp == null && o.Flight < 0.1 && i * H > 6) disp = o.RudderDeg;
                }
                double max = R2(mx), fly = R2(sim.Out.RudderDeg), flight = R2(sim.Out.Flight);
                ok &= max < 10 && Math.Abs(fly) < 6 && flight > 0.99;
                bal.Add($"{boat}: max {max} disp {(disp.HasValue ? R2(disp.Value).ToString() : "null")} fly {fly} flight {flight}");
            }
            Assert.IsTrue(ok, "Helm balance from rest at 15 kt / 100°: |rudder| < 10° through the takeoff, < 6° flying, all three take off: " + string.Join(" | ", bal));
        }

        [Test]
        public void RudderThrowBleedsSpeed()
        {
            var thr = new[] { 12.0, 30 }.Select(d =>
            {
                var sim = FlyH(); sim.SetControls(new ControlPatch { Helm = HelmMode.Rudder, Rudder = -d });
                for (int i = 0; i < 1.5 / H; i++) sim.Step(H);
                return (d, kt: R2(sim.Out.SpeedKt), cap: sim.Out.Capsized);
            }).ToArray();
            Assert.IsTrue(thr[0].kt - thr[1].kt >= 2 && !thr[0].cap && !thr[1].cap, $"Rudder: a 30° throw at ~17 kt costs ≥ 2 kt more than a 12° one over 1.5 s: 12° {thr[0].kt} kt, 30° {thr[1].kt} kt");
        }

        [Test]
        public void ManualTack()
        {
            var c = With(H14(FoilType.J), x => { x.Tws = 12; x.Twa = 55; x.MainSheet = 90; x.JibSheet = 90; x.CrewMode = CrewMode.Hike; });
            var sim = Make("hobie", c, 3);
            for (int i = 0; i < 25 / H; i++) sim.Step(H);
            int side0 = sim.St.TackSide; sim.SetControls(new ControlPatch { Helm = HelmMode.Rudder, Rudder = -20 });
            bool ok = true; double t = 0; double? flipT = null;
            for (; t < 20; t += H)
            {
                var o = sim.Step(H);
                double chk = o.U + o.Heading + o.Roll; if (double.IsNaN(chk) || double.IsInfinity(chk)) ok = false;
                if (flipT == null && sim.St.TackSide != side0) flipT = t;
                sim.SetControls(new ControlPatch { Rudder = sim.St.TackSide != side0 && o.TwaTrue > 40 ? 0 : (o.U < 0 ? 20 : -20) });
                if (o.Capsized) break;
            }
            Assert.IsTrue(ok && flipT != null && flipT < 5 && sim.Out.SpeedKt > 6 && !sim.Out.Capsized,
                $"Manual tack on the tiller (12 kt TWS): crew across in < 5 s, > 6 kt after 20 s: flip {(flipT.HasValue ? R2(flipT.Value).ToString() : "null")} s, end twa {R2(sim.Out.TwaTrue)}, kt {R2(sim.Out.SpeedKt)}");
        }

        [Test]
        public void Irons()
        {
            var c = With(H14(FoilType.J), x => { x.Tws = 12; x.Twa = 90; x.MainSheet = 60; x.JibSheet = 60; x.CrewMode = CrewMode.Tramp; });
            var sim = Make("hobie", c, 1);
            sim.SetControls(new ControlPatch { Helm = HelmMode.Rudder, Rudder = 0 }); sim.St.Psi = -Math.PI / 2 + 0.03;
            double minU = 9; bool ok = true; double? outT = null;
            for (double t = 0; t < 30; t += H)
            {
                var o = sim.Step(H); minU = Math.Min(minU, o.U);
                double chk = o.U + o.Heading + o.Roll + o.W; if (double.IsNaN(chk) || double.IsInfinity(chk)) ok = false;
                if (t > 4) sim.SetControls(new ControlPatch { Rudder = o.U < 0 ? 25 : -25 });
                if (outT == null && o.TwaTrue > 35) outT = t;
            }
            Assert.IsTrue(ok && minU < 0 && outT != null && outT < 15 && !sim.Out.Capsized,
                $"Irons: drifts astern (u < 0), out of irons (TWA > 35°) within 15 s: min u {R2(minU)} m/s, out at {(outT.HasValue ? R2(outT.Value).ToString() : "null")} s");
        }

        // ---------------------------------------------------------------- wind texture and the Sim assist level
        struct Gusty { public double lo, hi, twaErr, trace, kt; public bool cap; }
        static Gusty RunGusty(double seed)
        {
            var c = With(H14(FoilType.J), x => { x.Gust = 0.25; x.Shift = 10; x.WindSeed = seed; });
            var sim = Make("hobie", c, 3);
            double lo = 99, hi = 0, twaErr = 0, trace = 0;
            for (int i = 0; i < 120 / H; i++)
            {
                var o = sim.Step(H); lo = Math.Min(lo, o.WindKt); hi = Math.Max(hi, o.WindKt);
                if (i * H > 30) twaErr = Math.Max(twaErr, Math.Abs(o.TwaTrue - 100));
                if (i % 120 == 0) trace = (trace * 31 + JsRound(o.Px * 1000) + JsRound(o.Pz * 1000)) % 1e9;
            }
            return new Gusty { lo = R2(lo), hi = R2(hi), twaErr = R2(twaErr), trace = trace, cap = sim.Out.Capsized, kt = R2(sim.Out.SpeedKt) };
        }

        [Test]
        public void WindField_Deterministic_And_GustyHelm()
        {
            var a1 = RunGusty(7); var a2 = RunGusty(7); var b1 = RunGusty(8);
            Assert.IsTrue(a1.trace == a2.trace && a1.trace != b1.trace && a1.lo >= 12 && a1.hi <= 19.5 && a1.hi > 16.5,
                $"Wind field: same seed → identical 120 s run, another seed differs, puffs 0.8–1.3 × TWS: a1 lo {a1.lo} hi {a1.hi} trace {a1.trace}, b1 trace {b1.trace}");
            Assert.IsTrue(!a1.cap && !b1.cap && a1.twaErr < 4 && b1.twaErr < 4,
                $"Gusty + shifty 120 s (Full assists): helmsman holds TWA within 4°, no capsize: twaErr {a1.twaErr} / {b1.twaErr}, kt {a1.kt} / {b1.kt}");
        }

        [Test]
        public void SimAssist()
        {
            (double fly0, double peak, bool cap) SimRun(bool ease)
            {
                var c = With(H14(FoilType.J), x => { x.MainSheet = 65; x.JibSheet = 65; x.AutoEase = AutoEase.Late; });
                var sim = Make("hobie", c, 3);
                for (int i = 0; i < 30 / H; i++) sim.Step(H);
                double fly0 = sim.Out.Flight; sim.SetControls(new ControlPatch { Tws = 21 }); double mx = 0; bool done = false;
                for (int i = 0; i < 10 / H; i++)
                {
                    var o = sim.Step(H); double heel = -o.Roll * o.CrewSide * R2D; mx = Math.Max(mx, heel);
                    if (ease && !done && heel > 17) { sim.SetControls(new ControlPatch { MainSheet = 35, JibSheet = 45 }); done = true; }
                }
                return (R2(fly0), R2(mx), sim.Out.Capsized);
            }
            var sNo = SimRun(false); var sYes = SimRun(true);
            Assert.IsTrue(sNo.fly0 > 0.99 && !sNo.cap && !sYes.cap && sNo.peak - sYes.peak >= 2,
                $"Sim assists: flies at 15 kt on the edge, survives a 21 kt gust, a timely ease cuts the heel peak by ≥ 2°: no-ease {sNo}, ease {sYes}");
        }

        // ---------------------------------------------------------------- new boat classes
        static readonly double[][] TT =
        {
            new double[] { 40, 92, 92 }, new double[] { 60, 86, 86 }, new double[] { 75, 84, 84 }, new double[] { 90, 80, 80 }, new double[] { 105, 74, 74 },
            new double[] { 120, 64, 62 }, new double[] { 140, 50, 46 }, new double[] { 160, 38, 34 }, new double[] { 180, 28, 24 },
        };
        static (double m, double j) TrimForTT(double twa)
        {
            double a = Math.Min(Math.Max(twa, 40), 180);
            for (int i = 1; i < TT.Length; i++)
                if (a <= TT[i][0]) { var p = TT[i - 1]; var q = TT[i]; double t = (a - p[0]) / (q[0] - p[0]); return (p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t); }
            return (28, 24);
        }
        static double ClampN(double v, double a, double b) => v < a ? a : v > b ? b : v;
        // mirrors app.js auto-trim: trim to the real TWA, and let the main go when the bow is near the wind
        static void AutoTrim(FoilSim sim, double power = 1)
        {
            double tw = sim.Out.TwaTrue;
            var (om, oj) = TrimForTT(tw);
            if (tw < 35) om = 20 + (om - 20) * Math.Max(0, (tw - 20) / 15);
            double r = 60 * H;
            sim.SetControls(new ControlPatch
            {
                MainSheet = sim.Ctl.MainSheet + ClampN(6 + (om - 6) * power - sim.Ctl.MainSheet, -r, r),
                JibSheet = sim.Ctl.JibSheet + ClampN(6 + (oj - 6) * power - sim.Ctl.JibSheet, -r, r),
            });
        }
        static SimControls Std(double twa, double tws = 15) => new SimControls { Tws = tws, Twa = twa, MainSheet = 80, JibSheet = 80, CrewMode = CrewMode.Trapeze, Foil = FoilType.J };

        struct Steady { public double kt, heel, rud, lee; public bool cap; public override string ToString() => $"(kt {kt}, heel {heel}, rud {rud}, lee {lee}{(cap ? ", CAP" : "")})"; }
        static Steady RunSteady(string id, double twa, double T)
        {
            var sim = Make(id, Std(twa), 3); double hx = 0;
            for (int i = 0; i < T / H; i++) { var o = sim.Step(H); AutoTrim(sim); if (i * H > T - 10) hx = Math.Max(hx, -o.Roll * o.CrewSide * R2D); }
            var oo = sim.Out; return new Steady { kt = R2(oo.SpeedKt), heel = R2(hx), rud = R2(oo.RudderDeg), lee = R2(oo.LeewayDeg), cap = oo.Capsized };
        }
        static double Rest(string id)
        {
            var c = new SimControls { Tws = 0.01, Twa = 90, Foil = FoilType.J };
            var sim = Make(id, c, 0);
            for (int i = 0; i < 40 / H; i++) sim.Step(H);
            return R2(-sim.Out.Ride);
        }
        struct TackR { public double? flip; public double twa, kt; public bool cap; public override string ToString() => $"(flip {(flip.HasValue ? flip.Value.ToString() : "null")}, twa {twa}, kt {kt}{(cap ? ", CAP" : "")})"; }
        static TackR RunTack(string id, double T, double wait)
        {
            var sim = Make(id, Std(45), 3);
            for (int i = 0; i < T / H; i++) { sim.Step(H); AutoTrim(sim); }
            int s0 = sim.St.TackSide; sim.SetTackSide(-s0); double? flip = null; bool cap = false;
            for (int i = 0; i < wait / H; i++)
            {
                var o = sim.Step(H); AutoTrim(sim);
                if (flip == null && sim.St.TackSide != s0) flip = R2(i * H);
                if (o.Capsized) { cap = true; break; }
            }
            return new TackR { flip = flip, twa = R2(sim.Out.TwaTrue), kt = R2(sim.Out.SpeedKt), cap = cap };
        }

        [Test]
        public void NewClasses_FloatAtWaterline()
        {
            double a = Rest("49er"), b = Rest("skiff18"), c = Rest("jclass");
            Assert.IsTrue(Math.Abs(a - 0.14) < 0.04 && Math.Abs(b - 0.13) < 0.04 && Math.Abs(c - 1.30) < 0.10,
                $"New classes float at the drawn waterline: skiffs within 4 cm, J-class within 10 cm: 49er {a} skiff18 {b} jclass {c}");
        }

        [Test]
        public void FortyNiner_Polars()
        {
            var e = new[] { RunSteady("49er", 45, 40), RunSteady("49er", 100, 40) };
            Assert.IsTrue(InR(e[0].kt, 8, 10.5) && InR(e[1].kt, 14, 19) && e.All(r => r.heel < 14 && Math.Abs(r.rud) < 6 && !r.cap),
                "49er 15 kt: upwind 45° 8–10.5 kt, reach 100° 14–19 kt, flat (< 14°), |rudder| < 6°: " + string.Join(" ", e));
        }

        [Test]
        public void Skiff18_Polars()
        {
            var e = new[] { RunSteady("skiff18", 45, 40), RunSteady("skiff18", 100, 40) };
            Assert.IsTrue(InR(e[0].kt, 9.5, 12) && InR(e[1].kt, 16, 21) && e.All(r => r.heel < 14 && Math.Abs(r.rud) < 6 && !r.cap),
                "18ft skiff 15 kt: upwind 45° 9.5–12 kt, reach 100° 16–21 kt, flat (< 14°), |rudder| < 6°: " + string.Join(" ", e));
        }

        [Test]
        public void JClass_Polars()
        {
            var e = new[] { RunSteady("jclass", 45, 120), RunSteady("jclass", 100, 120) };
            Assert.IsTrue(InR(e[0].kt, 8.5, 11) && InR(e[0].heel, 15, 25) && InR(e[1].kt, 10, 13) && InR(e[0].rud, 0, 6) && e.All(r => !r.cap),
                "J-Class 15 kt: upwind 45° 8.5–11 kt at 15–25° heel, reach 100° 10–13 kt, light weather helm: " + string.Join(" ", e));
        }

        [Test]
        public void Imoca()
        {
            double rI = Rest("imoca");
            (double kt, double lift, double rud, bool cap) St(double twa, double tws)
            {
                var c = Std(twa, tws); c.AutoRake = true; c.Rake = 4;
                var sim = Make("imoca", c, 4);
                for (int i = 0; i < 90 / H; i++) { sim.Step(H); AutoTrim(sim); }
                return (R2(sim.Out.SpeedKt), R2(sim.Out.LiftPct), R2(sim.Out.RudderDeg), sim.Out.Capsized);
            }
            var im = new[] { St(45, 15), St(100, 15), St(110, 20) };
            var it = RunTack("imoca", 60, 90);
            Assert.IsTrue(Math.Abs(rI - 0.40) < 0.10 && InR(im[0].kt, 8.5, 12) && InR(im[1].kt, 19, 25) && InR(im[2].kt, 25, 32) && InR(im[2].lift, 35, 60)
                && im.All(r => Math.Abs(r.rud) < 6 && !r.cap) && it.flip != null && it.flip < 15 && InR(it.twa, 40, 50) && !it.cap,
                $"IMOCA 60: floats within 10 cm, upwind 8.5–12 kt, reach 19–25 / 25–32 kt with the foil carrying 35–60 %, light helm, tacks: rest {rI} {string.Join(" ", im)} tack {it}");
        }

        [Test]
        public void AutopilotTacks()
        {
            var a = RunTack("49er", 30, 20); var b = RunTack("skiff18", 30, 20); var j = RunTack("jclass", 90, 120);
            var all = new[] { a, b, j };
            Assert.IsTrue(a.flip < 4 && b.flip < 4 && j.flip < 35 && all.All(r => r.flip != null && InR(r.twa, 40, 50) && !r.cap) && a.kt > 7 && b.kt > 7 && j.kt > 6,
                $"Autopilot tacks: skiffs across in < 4 s, J-Class in < 35 s; all back to 40–50° TWA and moving: 49er {a} skiff18 {b} jclass {j}");
        }

        [Test]
        public void Nacra17()
        {
            var rc = new SimControls { Tws = 0.01, Twa = 90, Foil = FoilType.J, CrewMode = CrewMode.Tramp };
            var rs = Make("nacra17", rc, 0);
            for (int i = 0; i < 20 / H; i++) rs.Step(H);
            var sim = Make("nacra17", H14(FoilType.J), 3); double? tf = null; double mn = 9, mx = -9;
            for (int i = 0; i < 70 / H; i++)
            {
                var o = sim.Step(H);
                if (tf == null && o.Flight > 0.99) tf = i * H;
                if (i * H > 40) { mn = Math.Min(mn, o.Ride); mx = Math.Max(mx, o.Ride); }
            }
            double rest = R2(-rs.Out.Ride), kt = R2(sim.Out.SpeedKt);
            Assert.IsTrue(Math.Abs(rest - 0.12) < 0.04 && tf != null && tf < 12 && mn > 0.4 && mx < 0.95 && mx - mn < 0.15 && InR(kt, 17, 23) && !sim.Out.Capsized,
                $"Nacra 17 15 kt/100: floats within 4 cm of 0.12 m, airborne < 12 s, steady ride 0.4–0.95 m (swing < 0.15), 17–23 kt: rest {rest} takeoff {tf} ride [{R2(mn)}, {R2(mx)}] kt {kt}");
        }

        // ---------------------------------------------------------------- wave-coupled
        [Test]
        public void H14_WaveCoupled()
        {
            var wj = Run("hobie", H14(FoilType.J), waves: true);
            Assert.IsTrue(!wj.Capsized && wj.Flight > 0.9 && wj.Vent < 0.2, "H14 J wave-coupled 15 kt chop: flies, < 20 % ventilation, no capsize: " + wj);
        }

        [Test]
        public void Ilca_WaveCoupled()
        {
            var wi = Run("ilca", IlcaTrim(15, 100, -0.6), waves: true);
            Assert.IsTrue(!wi.Capsized && wi.Flight == 0, "ILCA wave-coupled 15 kt chop: sails, no capsize, no foiling: " + wi);
        }
    }
}
