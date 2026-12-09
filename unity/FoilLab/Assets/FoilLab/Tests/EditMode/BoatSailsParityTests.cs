// BoatSailsParityTests.cs — HobieSails (mast, mainsail, jib and their dynamics) replayed against boat.js's own arrays:
// Golden/BoatSails-hobie.txt, written by unity/tools/extract_boat_sails.mjs from update(S) over a scripted scenario
// (steady trim, a tack, eased and luffing with the jib half furled, a hard-sheeted gust). Positions are compared to 3e-4 m
// (float32 storage plus V8's vs .NET's sin / pow), normals to 1e-2 (area-weighted, so a sliver triangle moves them most).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using FoilLab.Sim;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class BoatSailsParityTests
    {
        static double D(string s) => double.Parse(s, CultureInfo.InvariantCulture);
        static float[] Floats(string[] t, int from) { var a = new float[t.Length - from]; for (int i = 0; i < a.Length; i++) a[i] = (float)D(t[from + i]); return a; }
        static uint FnvU16(int[] idx) { uint h = 0x811c9dc5; foreach (var v in idx) { h ^= (uint)(v & 255); h *= 16777619; h ^= (uint)((v >> 8) & 255); h *= 16777619; } return h; }

        [Test]
        public void SailsMatchBoatJs()
        {
            var lines = File.ReadAllLines(Path.Combine(Golden.Dir, "BoatSails-hobie.txt"));
            var frames = new List<SailInput>(); var P = new Dictionary<(int, string), (bool vis, float[] v)>(); var N = new Dictionary<(int, string), float[]>();
            var idxInfo = new Dictionary<string, (int len, uint fnv, int verts)>();
            var R = new Dictionary<(int, string), (bool vis, double[] v)>(); var rudders = new List<double>();
            foreach (var line in lines)
            {
                var t = line.Split(' ');
                switch (t[0])
                {
                    case "S":   // S i t dt side tws aws awa mainAngle jibAngle mainLoad mainLuff jibLoad jibLuff jibFurl
                        frames.Add(new SailInput
                        {
                            T = D(t[2]), Dt = D(t[3]), CrewSide = int.Parse(t[4]), Tws = D(t[5]), Aws = D(t[6]), AwaLocal = D(t[7]),
                            MainAngle = D(t[8]), JibAngle = D(t[9]), MainLoad = D(t[10]), MainLuff = D(t[11]), JibLoad = D(t[12]), JibLuff = D(t[13]), JibFurl = D(t[14]),
                            HasTws = frames.Count > 0, HasAws = frames.Count > 0, HasJibAngle = true,   // frame 0: createBoat's call passes only wind.awaLocal
                        });
                        rudders.Add(D(t[15]));
                        break;
                    case "R": { var v = new double[8]; for (int k = 0; k < 8; k++) v[k] = D(t[4 + k]); R[(int.Parse(t[1]), t[2])] = (t[3] == "1", v); break; }
                    case "I": idxInfo[t[1]] = (int.Parse(t[2]), uint.Parse(t[3]), int.Parse(t[4])); break;
                    case "P": P[(int.Parse(t[1]), t[2])] = (t[3] == "1", Floats(t, 4)); break;
                    case "N": N[(int.Parse(t[1]), t[2])] = Floats(t, 3); break;
                }
            }
            var sails = new HobieSails(); var rig = new HobieRig();
            int checkedFrames = 0;
            for (int i = 0; i < frames.Count; i++)
            {
                sails.Update(frames[i]); rig.Update(sails, rudders[i], frames[i].AwaLocal);
                CheckRig(R, i, rig);
                foreach (var name in new[] { "mast", "main", "jib" })
                {
                    if (!P.TryGetValue((i, name), out var g)) continue;
                    var pos = name == "mast" ? sails.MastPos : name == "main" ? sails.MainPos : sails.JibPos;
                    if (name == "jib") Assert.AreEqual(g.vis, sails.JibVisible, $"frame {i} jib visible");
                    if (name == "jib" && !g.vis) continue;
                    Assert.AreEqual(g.v.Length, pos.Length, $"frame {i} {name} length");
                    Near(g.v, pos, 3e-4f, $"frame {i} {name} position");
                    if (N.TryGetValue((i, name), out var gn)) Near(gn, name == "mast" ? sails.MastNormal : name == "main" ? sails.MainNormal : sails.JibNormal, 1e-2f, $"frame {i} {name} normal");
                }
                if (P.ContainsKey((i, "mast"))) checkedFrames++;
            }
            Assert.Greater(checkedFrames, 8);
            // index buffers (the mast's winding is decided once from its volume)
            foreach (var (name, idx) in new[] { ("mast", sails.MastIndex), ("main", sails.MainIndex), ("jib", sails.JibIndex) })
            {
                var e = idxInfo[name];
                Assert.AreEqual(e.len, idx.Length, name + " index length");
                Assert.AreEqual(e.fnv, FnvU16(idx), name + " index hash");
            }
            Assert.AreEqual(idxInfo["main"].verts, sails.MainPos.Length / 3);
        }

        // the rods (setRod: a, b, radius) and fittings boat.js's update() moved, at every recorded frame (the `R` records)
        static void CheckRig(Dictionary<(int, string), (bool vis, double[] v)> R, int i, HobieRig g)
        {
            var rods = new Dictionary<string, Rod> { ["forestay"] = g.Forestay, ["jibHalyard"] = g.JibHalyard, ["tillerBar"] = g.TillerBar, ["sheet0"] = g.Sheet0, ["sheet1"] = g.Sheet1, ["sheet2"] = g.Sheet2, ["sheet3"] = g.Sheet3,
                ["shroudS"] = g.ShroudS, ["shroudP"] = g.ShroudP, ["adjS"] = g.AdjusterS, ["adjP"] = g.AdjusterP, ["jibSheet1"] = g.JibSheet1, ["jibSheet2"] = g.JibSheet2 };
            var pts = new Dictionary<string, (double x, double y, double z)> { ["houndsRing"] = g.Hounds, ["mastCap"] = g.MastCap, ["clewBlock"] = g.ClewBlock, ["travCar"] = g.TravCar, ["travBlock"] = g.TravBlock,
                ["tillerUJ"] = g.TillerUJ, ["jibFairlead"] = g.JibFairlead, ["jibClewRing"] = g.JibClewRing };
            foreach (var kv in R)
            {
                if (kv.Key.Item1 != i) continue;
                var w = kv.Value.v; string n = kv.Key.Item2; double tol = 3e-6;   // boat.js stores these in Float32 (positions to ~1e-7 at 7 m)
                if (rods.TryGetValue(n, out var r))
                {
                    Assert.AreEqual(kv.Value.vis, r.Visible, $"frame {i} {n} visible");
                    var got = new[] { r.Ax, r.Ay, r.Az, r.Bx, r.By, r.Bz, r.Radius };
                    for (int k = 0; k < 7; k++) Assert.AreEqual(w[k], got[k], tol, $"frame {i} {n}[{k}]");
                }
                else if (pts.TryGetValue(n, out var p))
                {
                    Assert.AreEqual(w[0], p.x, tol, $"frame {i} {n}.x"); Assert.AreEqual(w[1], p.y, tol, $"frame {i} {n}.y"); Assert.AreEqual(w[2], p.z, tol, $"frame {i} {n}.z");
                    if (n == "mastCap") Assert.AreEqual(w[7], g.MastCapYaw, tol, $"frame {i} mastCap yaw");
                }
                else Assert.Fail("unknown rig record " + n);
            }
        }

        static void Near(float[] want, float[] got, float tol, string what)
        {
            float worst = 0; int at = -1;
            for (int i = 0; i < want.Length; i++) { float d = Math.Abs(want[i] - got[i]); if (d > worst || float.IsNaN(d)) { worst = d; at = i; } }
            Assert.LessOrEqual(worst, tol, $"{what}: worst |diff| {worst} at {at} (want {(at >= 0 ? want[at] : 0)}, got {(at >= 0 ? got[at] : 0)})");
        }
    }
}
