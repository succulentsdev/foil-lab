// CourseParityTests.cs — CourseAutopilot against course.js. (1) The marks and bounds createCourse computed on the real
// terrain with landmarks.js's points and obstacles (Data/Baked/course.json) recomputed here from TerrainQueries. (2) Open-
// loop replays of two runs with the real physics.js + course.js (Golden/CourseReplay-*.txt.gz, unity/tools/
// extract_course.mjs): every physics step's inputs (sim.out, sim.st, sim.ctl) are fed to the C# autopilot through a fake
// sim, and every control it sends, every setTackSide / reset / hand-back, the phase and the gybe stage must match.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text.RegularExpressions;
using FoilLab.Sim;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class CourseParityTests
    {
        static string Baked(string name) => Path.Combine(Golden.Dir, "..", "..", "..", "Data", "Baked", name);
        static double D(string s) => double.Parse(s, CultureInfo.InvariantCulture);

        sealed class FakeSim : ICourseSim
        {
            public SimState St { get; } = new SimState();
            public SimControls Ctl { get; } = new SimControls();
            public readonly List<string> Calls = new List<string>();
            public void SetControls(ControlPatch c)
            {
                var parts = new List<string>();
                if (c.Twa.HasValue) parts.Add("twa=" + c.Twa.Value.ToString("R", CultureInfo.InvariantCulture));
                if (c.MainSheet.HasValue) parts.Add("mainSheet=" + c.MainSheet.Value.ToString("R", CultureInfo.InvariantCulture));
                if (c.JibSheet.HasValue) parts.Add("jibSheet=" + c.JibSheet.Value.ToString("R", CultureInfo.InvariantCulture));
                if (c.CrewMode.HasValue) parts.Add("crewMode=" + c.CrewMode.Value.ToString().ToLowerInvariant());
                if (c.AutoRake.HasValue) parts.Add("autoRake=" + (c.AutoRake.Value ? "true" : "false"));
                Calls.Add("C" + string.Join(",", parts));
                c.ApplyTo(Ctl);
            }
            public void SetTackSide(int side) => Calls.Add("T" + side);
            public void Reset(ResetOptions o)
            {
                var c = o.Controls;
                Calls.Add("R" + string.Join(",", new[] { "twa=" + c.Twa, "mainSheet=" + c.MainSheet, "jibSheet=" + c.JibSheet, "u0=" + o.U0, "px=" + o.Px, "pz=" + o.Pz, "tackSide=" + o.TackSide }));
                c.ApplyTo(Ctl);
            }
        }

        static CourseAutopilot Make(FakeSim sim, List<string> calls)
        {
            int Dem(string n, out byte[] rgba) { rgba = EnvironmentView.DecodeShorePng(File.ReadAllBytes(Baked(n))); return (int)Math.Round(Math.Sqrt(rgba.Length / 4)); }
            int wn = Dem("cda-near.png.bytes", out var near), wm = Dem("cda-mid.png.bytes", out var mid), wf = Dem("cda-far.png.bytes", out var far);
            var shore = new ShoreField(EnvironmentView.DecodeShorePng(File.ReadAllBytes(Baked("shore-field.png.bytes"))), ShoreField.ReadSdf(File.ReadAllBytes(Baked("shore-sdf.bin.bytes"))));
            var q = new TerrainQueries(near, wn, mid, wm, far, wf, shore);
            var j = CourseView.Parse(File.ReadAllText(Baked("course.json")));
            return new CourseAutopilot(sim, q.DistanceToShore, q.IsWater, CourseView.PointsOf(j), new List<CoursePoint>(j.obstacles), j.config)
            { CanTakeOver = () => true, OnTakeover = () => calls.Add("H") };
        }

        static Dictionary<string, string> KV(string s)
        {
            var d = new Dictionary<string, string>();
            foreach (var p in s.Split(',')) { var kv = p.Split('='); if (kv.Length == 2) d[kv[0]] = kv[1]; }
            return d;
        }

        static void AssertCall(string web, string cs, string where)
        {
            Assert.AreEqual(web[0], cs[0], $"{where}: call kind {web} vs {cs}");
            if (web[0] == 'C')
            {
                var a = KV(web.Substring(1)); var b = KV(cs.Substring(1));
                CollectionAssert.AreEquivalent(a.Keys, b.Keys, $"{where}: control keys {web} vs {cs}");
                foreach (var k in a.Keys)
                {
                    if (double.TryParse(a[k], NumberStyles.Float, CultureInfo.InvariantCulture, out var x))
                        Assert.AreEqual(x, D(b[k]), 1e-9 * Math.Max(1, Math.Abs(x)), $"{where}: {k}");
                    else Assert.AreEqual(a[k], b[k], $"{where}: {k}");
                }
            }
            else if (web[0] == 'R')
            {   // R{json} vs Rk=v: twa, sheets, u0, px, pz, tackSide
                var b = KV(cs.Substring(1));
                foreach (var k in new[] { "twa", "mainSheet", "jibSheet", "u0", "px", "pz", "tackSide" })
                {
                    var m = Regex.Match(web, "\"" + k + "\":(-?[0-9.eE+-]+)");
                    Assert.IsTrue(m.Success, $"{where}: reset {k}");
                    Assert.AreEqual(D(m.Groups[1].Value), D(b[k]), 1e-9 * Math.Max(1, Math.Abs(D(m.Groups[1].Value))), $"{where}: reset {k}");
                }
            }
            else Assert.AreEqual(web, cs, where);
        }

        [Test]
        public void MarksAndBoundsMatchCourseJs()
        {
            var sim = new FakeSim(); var c = Make(sim, sim.Calls);
            var json = File.ReadAllText(Baked("course.json"));
            int mi = json.IndexOf("\"marks\"", StringComparison.Ordinal), bi = json.IndexOf("\"bounds\"", StringComparison.Ordinal);
            double Get(string key) => D(new Regex("\"" + key + "\": (-?[0-9.eE+-]+)").Match(json, key == "ax" || key == "bx" || key == "az" || key == "r" ? bi : mi).Groups[1].Value);
            Assert.AreEqual(Get("xW"), c.Mk.xW, 1e-9, "west mark");
            Assert.AreEqual(Get("xE"), c.Mk.xE, 1e-9, "east mark");
            Assert.AreEqual(Get("zW"), c.Mk.zW, 1e-9);
            Assert.AreEqual(Get("zE"), c.Mk.zE, 1e-9);
            Assert.AreEqual(Get("ax"), c.Bd.ax, 1e-9); Assert.AreEqual(Get("bx"), c.Bd.bx, 1e-9);
            Assert.AreEqual(Get("az"), c.Bd.az, 1e-9); Assert.AreEqual(Get("r"), c.Bd.r, 1e-9);
        }

        [TestCase("auto")]
        [TestCase("keeper")]
        public void ReplayMatchesCourseJs(string name)
        {
            string[] lines;
            using (var gz = new GZipStream(File.OpenRead(Path.Combine(Golden.Dir, $"CourseReplay-{name}.txt.gz")), CompressionMode.Decompress))
            using (var r = new StreamReader(gz)) lines = r.ReadToEnd().Split('\n');
            var sim = new FakeSim();
            var course = Make(sim, sim.Calls);
            int li = 2;
            if (lines[li].StartsWith("# setup calls "))
            {
                var setup = lines[li].Substring("# setup calls ".Length).Split(';');
                if (name == "auto") course.Start();
                Assert.AreEqual(setup.Length, sim.Calls.Count, "setup calls");
                for (int i = 0; i < setup.Length; i++) AssertCall(setup[i], sim.Calls[i], "setup");
                li++;
            }
            sim.Calls.Clear();
            int steps = 0;
            for (; li < lines.Length; li++)
            {
                var line = lines[li]; if (line.Length == 0 || line[0] == '#') continue;
                var f = line.Split('|');
                var o = f[0].Trim().Split(' '); var st = f[1].Trim().Split(' '); var ctl = f[2].Trim().Split(' ');
                var co = new CourseOut { Px = D(o[0]), Pz = D(o[1]), Heading = D(o[2]), Roll = D(o[3]), Flight = D(o[4]), SpeedKt = D(o[5]), SideF = D(o[6]), Capsized = o[7] == "1" };
                sim.St.T = D(st[0]); sim.St.TackSide = (int)D(st[1]); sim.St.P = D(st[2]);
                sim.Ctl.Twa = D(ctl[0]); sim.Ctl.MainSheet = D(ctl[1]); sim.Ctl.JibSheet = D(ctl[2]); sim.Ctl.CrewMode = (CrewMode)(int)D(ctl[3]); sim.Ctl.AutoRake = ctl[4] == "1";
                course.Update(1.0 / 120, co);
                string where = $"{name} step {steps} (t {st[0]})";
                var web = f[3].Trim() == "-" ? new string[0] : f[3].Trim().Split(';');
                Assert.AreEqual(web.Length, sim.Calls.Count, $"{where}: call count ({f[3].Trim()} vs {string.Join(";", sim.Calls)})");
                for (int i = 0; i < web.Length; i++) AssertCall(web[i], sim.Calls[i], where);
                var ph = f[4].Trim().Split(' ');
                Assert.AreEqual(ph[0], course.Phase, $"{where}: phase");
                Assert.AreEqual(ph[1] == "-" ? null : ph[1], course.GybeStage, $"{where}: gybe stage");
                sim.Calls.Clear();
                steps++;
            }
            Assert.Greater(steps, 10000);
        }
    }
}
