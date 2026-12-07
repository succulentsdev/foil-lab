// GoldenParityTests.cs — the C# sim against traces recorded from the web build's physics.js / waves.js
// (tests/_unity_golden.mjs writes Golden/*.txt). Each scenario is rebuilt exactly as the JS script ran it.
//
// Tolerances: both sides run IEEE doubles with the same expression order, but sin / cos / exp / pow / atan2 come from
// different math libraries (V8's fdlibm port vs the .NET runtime's), which can differ in the last bit. Over a few seconds
// of a stable trace that stays near 1e-9 relative; long or chaotic runs (30 s, porpoising T foil, tacks) are given more
// room. A failure message names the worst column, step and both values, so a drift can be traced to its term.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using FoilLab.Sim;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public static class Golden
    {
        public static string Dir
        {
            get
            {
                // Unity runs EditMode tests with the project root as the working directory
                var d = new DirectoryInfo(Directory.GetCurrentDirectory());
                for (; d != null; d = d.Parent)
                {
                    var p = Path.Combine(d.FullName, "Assets", "FoilLab", "Tests", "EditMode", "Golden");
                    if (Directory.Exists(p)) return p;
                }
                throw new DirectoryNotFoundException("Golden traces not found (run node tests/_unity_golden.mjs in the web repo)");
            }
        }

        public static (string[] cols, List<double[]> rows) Load(string name)
        {
            var lines = File.ReadAllLines(Path.Combine(Dir, name + ".txt"));
            var cols = lines[0].TrimStart('#', ' ').Split(' ');
            var rows = new List<double[]>();
            for (int i = 1; i < lines.Length; i++)
            {
                if (string.IsNullOrWhiteSpace(lines[i])) continue;
                var parts = lines[i].Split(' ');
                var r = new double[parts.Length];
                for (int j = 0; j < parts.Length; j++) r[j] = Parse(parts[j]);
                rows.Add(r);
            }
            return (cols, rows);
        }

        static double Parse(string s)
        {
            if (s == "NaN") return double.NaN;
            if (s == "Inf") return double.PositiveInfinity;
            if (s == "-Inf") return double.NegativeInfinity;
            return double.Parse(s, NumberStyles.Float, CultureInfo.InvariantCulture);
        }

        public static bool Close(double a, double b, double tol)
        {
            if (double.IsNaN(a) || double.IsNaN(b)) return double.IsNaN(a) && double.IsNaN(b);
            if (double.IsInfinity(a) || double.IsInfinity(b)) return a == b;
            return Math.Abs(a - b) <= tol * (1 + Math.Abs(b));
        }
    }

    public class GoldenParityTests
    {
        const double H = 1.0 / 120, KT = SimMath.KT;

        static double Col(FoilSim sim, string c)
        {
            var st = sim.St; var o = sim.Out;
            switch (c)
            {
                case "t": return st.T; case "u": return st.U; case "w": return st.W; case "vy": return st.Vy; case "yc": return st.Yc;
                case "th": return st.Th; case "q": return st.Q; case "ph": return st.Ph; case "p": return st.P; case "psi": return st.Psi;
                case "r": return st.R; case "px": return st.Px; case "pz": return st.Pz; case "delta": return st.Delta; case "ease": return st.Ease;
                case "rakeUsed": return st.RakeUsed; case "flap": return st.Flap; case "cant0": return st.Cant[0]; case "cant1": return st.Cant[1];
                case "tackSide": return st.TackSide; case "jibTack": return st.JibTack; case "hike": return st.Hike;
                case "ride": return o.Ride; case "speedKt": return o.SpeedKt; case "leewayDeg": return o.LeewayDeg; case "liftVert": return o.LiftVert;
                case "foilDrag": return o.FoilDrag; case "drive": return o.Drive; case "sideF": return o.SideF; case "aws": return o.Aws; case "awa": return o.Awa;
                case "flight": return o.Flight; case "planeLift": return o.PlaneLift; case "windKt": return o.WindKt; case "twaTrue": return o.TwaTrue;
                case "Myaw": return o.Myaw; case "buoy": return o.Buoy; case "waveDrag": return o.WaveDrag;
            }
            throw new ArgumentException("unknown column " + c);
        }

        static void Compare(string name, FoilSim sim, string[] cols, double[] want, int row, double tol, ref string worst, ref double worstErr)
        {
            for (int j = 0; j < cols.Length; j++)
            {
                double got = Col(sim, cols[j]);
                double err = Math.Abs(got - want[j]) / (1 + Math.Abs(want[j]));
                if (!Golden.Close(got, want[j], tol) && (err > worstErr || double.IsNaN(err)))
                { worstErr = double.IsNaN(err) ? double.PositiveInfinity : err; worst = $"{name} row {row} {cols[j]}: C# {got:R} vs JS {want[j]:R}"; }
            }
        }

        static SimControls H14(FoilType f) => new SimControls { Tws = 15, Twa = 100, MainSheet = 78, JibSheet = 78, CrewMode = CrewMode.Trapeze, CrewX = -1, AutoRake = true, Rake = 4.0, Foil = f };
        static SimControls AC() => new SimControls { Foil = FoilType.J, Twa = 100, MainSheet = 80, JibSheet = 80, CrewMode = CrewMode.Trapeze, CrewX = -0.3, AutoRake = true, Rake = 4.0, Tws = 15 };
        static SimControls Plain(double tws, double twa) => new SimControls { Foil = FoilType.J, Tws = tws, Twa = twa, MainSheet = 80, JibSheet = 80, CrewMode = CrewMode.Trapeze };
        static SimControls With(SimControls c, Action<SimControls> f) { f(c); return c; }

        public sealed class Scenario
        {
            public string Name, Boat; public SimControls Ctl; public double U0; public WaveSpectrum? Waves; public double T = 3; public int Every = 4;
            public Action<FoilSim, double> Hook; public double Tol = 1e-7;
            public override string ToString() => Name;
        }

        static IEnumerable<Scenario> Scenarios()
        {
            yield return new Scenario { Name = "hobie_j_reach", Boat = "hobie", Ctl = H14(FoilType.J), U0 = 3 };
            yield return new Scenario { Name = "hobie_j_reach_30s", Boat = "hobie", Ctl = H14(FoilType.J), U0 = 3, T = 30, Every = 120, Tol = 1e-4 };
            yield return new Scenario { Name = "hobie_t_fixed", Boat = "hobie", Ctl = With(H14(FoilType.T), c => c.AutoRake = false), U0 = 3 };
            yield return new Scenario { Name = "hobie_z_classic", Boat = "hobie", Ctl = With(H14(FoilType.Z), c => c.Yaw = YawMode.Classic), U0 = 3 };
            yield return new Scenario { Name = "hobie_j_gerstner4", Boat = "hobie", Ctl = H14(FoilType.J), U0 = 3, Waves = WaveSpectrum.Gerstner4 };
            yield return new Scenario { Name = "hobie_j_jonswap", Boat = "hobie", Ctl = H14(FoilType.J), U0 = 3, Waves = WaveSpectrum.Jonswap };
            yield return new Scenario { Name = "hobie_j_gusty", Boat = "hobie", Ctl = With(H14(FoilType.J), c => { c.Gust = 0.25; c.Shift = 10; c.WindSeed = 7; }), U0 = 3 };
            yield return new Scenario { Name = "hobie_tiller", Boat = "hobie", Ctl = With(H14(FoilType.J), c => { c.Helm = HelmMode.Rudder; c.Rudder = -12; }), U0 = 3 };
            yield return new Scenario { Name = "hobie_sim_assist", Boat = "hobie", Ctl = With(H14(FoilType.J), c => { c.AutoEase = AutoEase.Late; c.MainSheet = 65; c.JibSheet = 65; }), U0 = 3 };
            yield return new Scenario { Name = "ac75_reach", Boat = "ac75", Ctl = AC(), U0 = 6 };
            yield return new Scenario { Name = "ac50_reach", Boat = "ac50", Ctl = AC(), U0 = 6 };
            TrimSchedule.TrimFor(120, out double im, out double ij);
            yield return new Scenario { Name = "ilca_reach", Boat = "ilca", Ctl = new SimControls { Foil = FoilType.J, Tws = 16, Twa = 120, MainSheet = im, JibSheet = ij, CrewMode = CrewMode.Trapeze, CrewX = -1 }, U0 = 3 };
            yield return new Scenario { Name = "hobie16_reach", Boat = "hobie16", Ctl = Plain(15, 100), U0 = 3 };
            yield return new Scenario { Name = "nacra17_reach", Boat = "nacra17", Ctl = H14(FoilType.J), U0 = 3 };
            yield return new Scenario { Name = "49er_upwind", Boat = "49er", Ctl = Plain(15, 45), U0 = 3 };
            yield return new Scenario { Name = "skiff18_reach", Boat = "skiff18", Ctl = Plain(15, 100), U0 = 3 };
            yield return new Scenario { Name = "imoca_reach", Boat = "imoca", Ctl = With(Plain(20, 110), c => { c.AutoRake = true; c.Rake = 4; }), U0 = 4 };
            yield return new Scenario { Name = "jclass_upwind", Boat = "jclass", Ctl = Plain(15, 45), U0 = 3 };
            yield return new Scenario
            {
                Name = "hobie_tack_cmd", Boat = "hobie", Ctl = With(H14(FoilType.J), c => { c.Tws = 12; c.Twa = 55; c.CrewMode = CrewMode.Hike; }), U0 = 3, T = 6, Tol = 1e-5,
                Hook = (sim, t) => { if (Math.Abs(t - 1) < H / 2) sim.SetTackSide(-sim.St.TackSide); },
            };
            yield return new Scenario
            {
                Name = "hobie_twa_change", Boat = "hobie", Ctl = H14(FoilType.J), U0 = 3, T = 4, Tol = 1e-6,
                Hook = (sim, t) => { if (Math.Abs(t - 0.5) < H / 2) sim.SetControls(new ControlPatch { Twa = 60 }); },
            };
        }

        [TestCaseSource(nameof(Scenarios))]
        public void Trace(Scenario s)
        {
            var (cols, rows) = Golden.Load(s.Name);
            WaveModel w = null;
            if (s.Waves.HasValue) { w = new WaveModel(s.Waves.Value); w.SetMode(WaveMode.Chop); }
            var sim = new FoilSim(s.Boat, s.Ctl, w);
            sim.Reset(new ResetOptions { Controls = ControlPatch.From(s.Ctl), U0 = s.U0 });
            string worst = null; double worstErr = 0; int r = 0;
            Compare(s.Name, sim, cols, rows[r++], 0, s.Tol, ref worst, ref worstErr);
            int N = (int)Math.Round(s.T / H);
            for (int i = 0; i < N; i++)
            {
                w?.Update(H, sim.Ctl.Tws * KT, -Math.PI / 2);
                s.Hook?.Invoke(sim, i * H);
                sim.Step(H);
                if ((i + 1) % s.Every == 0) Compare(s.Name, sim, cols, rows[r], r++, s.Tol, ref worst, ref worstErr);
            }
            Assert.AreEqual(rows.Count, r, "row count");
            Assert.IsNull(worst, worst);
        }

        [Test]
        public void AdvanceAccumulator()
        {
            var (cols, rows) = Golden.Load("hobie_advance");
            var c = H14(FoilType.J);
            var sim = new FoilSim("hobie", c);
            sim.Reset(new ResetOptions { Controls = ControlPatch.From(c), U0 = 3 });
            double[] dts = { 0.016, 0.0167, 0.033, 0.2, 0.001, 0.05 };
            string worst = null; double worstErr = 0;
            Compare("hobie_advance", sim, cols, rows[0], 0, 1e-6, ref worst, ref worstErr);
            for (int i = 0; i < 120; i++) { sim.Advance(dts[i % dts.Length]); Compare("hobie_advance", sim, cols, rows[i + 1], i + 1, 1e-6, ref worst, ref worstErr); }
            Assert.IsNull(worst, worst);
        }

        [Test]
        public void WindFieldMatches()
        {
            var (_, rows) = Golden.Load("wind_field");
            foreach (var r in rows)
            {
                var f = new WindField(WindField.SeedFrom(r[0]));
                f.Sample(r[1], r[2], r[3], r[4], out double n, out double sh);
                Assert.IsTrue(Golden.Close(n, r[5], 1e-12), $"seed {r[0]} n {n:R} vs {r[5]:R}");
                Assert.IsTrue(Golden.Close(sh, r[6], 1e-12), $"seed {r[0]} shift {sh:R} vs {r[6]:R}");
            }
        }

        [Test]
        public void JonswapSeaMatches()
        {
            var (_, rows) = Golden.Load("jonswap_sea");
            Assert.AreEqual(WaveModel.NW, rows.Count);
            for (int i = 0; i < rows.Count; i++)
            {
                var c = WaveModel.JONSWAP_SEA[i]; var r = rows[i];
                double[] got = { c.lam, c.k, c.om, c.dx, c.dz, c.a, c.ph, c.spread };
                for (int j = 0; j < got.Length; j++) Assert.IsTrue(Golden.Close(got[j], r[j], 1e-10), $"bin {i} col {j}: {got[j]:R} vs {r[j]:R}");
            }
        }

        [Test]
        public void WaveModelMatches()
        {
            var (_, rows) = Golden.Load("waves");
            var specs = new[] { WaveSpectrum.Jonswap, WaveSpectrum.Gerstner4, WaveSpectrum.Classic };
            var models = new Dictionary<(int, int), WaveModel>();
            foreach (var r in rows)
            {
                var key = ((int)r[0], (int)r[1]);
                if (!models.TryGetValue(key, out var w))
                {
                    w = new WaveModel(specs[key.Item1]);
                    w.SetMode(key.Item2 == 1 ? WaveMode.Chop : WaveMode.Calm);
                    for (int i = 0; i < 240; i++) w.Update(H, 12 * KT, -Math.PI / 2);
                    w.SetPhysLength(0.6 * 4.27);
                    models[key] = w;
                }
                bool phys = r[5] == 1;
                double h = w.HeightAt(r[2], r[3], r[4], phys);
                w.VelocityAt(r[2], -0.4, r[3], r[4], phys, out double vx, out double vy, out double vz);
                string at = $"{specs[key.Item1]} chop={key.Item2} ({r[2]}, {r[3]}, t {r[4]}) phys={phys}";
                Assert.IsTrue(Golden.Close(h, r[6], 1e-10), $"{at} height {h:R} vs {r[6]:R}");
                Assert.IsTrue(Golden.Close(vx, r[7], 1e-10) && Golden.Close(vy, r[8], 1e-10) && Golden.Close(vz, r[9], 1e-10),
                    $"{at} velocity ({vx:R}, {vy:R}, {vz:R}) vs ({r[7]:R}, {r[8]:R}, {r[9]:R})");
            }
        }
    }
}
