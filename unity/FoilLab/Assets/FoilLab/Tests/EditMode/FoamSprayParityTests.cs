// FoamSprayParityTests.cs — FoamTrails and FoilSpray against wake.js (tests/_unity_foam_golden.mjs records the real
// module on these scenarios with Math.random replaced by mulberry32: Golden/FoamTrails.txt, Golden/FoilSpray.txt).
using System;
using System.Collections.Generic;
using FoilLab.Sim;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class FoamSprayParityTests
    {
        static bool Near(double a, double b) => Math.Abs(a - b) <= 1e-6 * (1 + Math.Abs(b));

        [Test]
        public void Mulberry32MatchesJs()
        {
            // mulberry32(12345) in JS: the first draw seeds the first trail
            var r = new Mulberry32(12345);
            double a = r.Next();
            Assert.That(a, Is.GreaterThanOrEqualTo(0).And.LessThan(1));
            var (_, rows) = Golden.Load("FoamTrails");
            foreach (var row in rows)
                if (row[0] == 1) { Assert.AreEqual((float)a, (float)row[8], "seed of the first trail (aA.w)"); break; }
        }

        [Test]
        public void FoamTrailsMatchWakeJs()
        {
            var (_, rows) = Golden.Load("FoamTrails");
            var stats = new Dictionary<int, double[]>();
            var verts = new Dictionary<int, List<double[]>>();
            var inds = new Dictionary<int, double[]>();
            foreach (var r in rows)
            {
                int f = (int)r[1];
                if (r[0] == 0) stats[f] = r;
                else if (r[0] == 1) { if (!verts.TryGetValue(f, out var l)) verts[f] = l = new List<double[]>(); l.Add(r); }
                else inds[f] = r;
            }
            var foam = new FoamTrails(small: true, new Mulberry32(12345), EnvLookData.FoamKelvin, EnvLookData.FoamHullWMax, EnvLookData.FoamStrutWMax);
            const int HP = 0, HS = 1, PSM0 = 2;
            double t = 0;
            for (int f = 0; f < 150; f++)
            {
                t += 1.0 / 60 + (f % 5) * 0.003;
                double v = Math.Min(1 + f * 0.08, 9), hdg = f * 0.004, dx = Math.Cos(hdg), dz = Math.Sin(hdg);
                double bx = 3 * f * 0.1 + v * t * 0.5, bz = 2 * Math.Sin(f * 0.02);
                if (f < 90) foam.Feed(HP, true, bx - 1.5 * dx - 0.6 * dz, bz - 1.5 * dz + 0.6 * dx, dx, dz, 0.7, v, t);
                else if (f == 90) foam.Release(HP, t, 0.8);
                foam.Feed(HS, true, bx - 1.5 * dx + 0.6 * dz, bz - 1.5 * dz - 0.6 * dx, dx, dz, 0.5 + 0.3 * Math.Sin(f * 0.1), v, t);
                if (f < 130) foam.Feed(PSM0, false, bx + (f >= 70 ? 4 : 0), bz + 0.8, dx * 2, dz * 2, 0.6, v, t);
                foam.Build(t);
                var s = stats[f];
                Assert.AreEqual((int)s[3], foam.TrailCount, "trails, frame " + f);
                Assert.AreEqual((int)s[4], foam.Vertices, "vertices, frame " + f);
                Assert.AreEqual((int)s[5], foam.Indices, "indices, frame " + f);
                Assert.AreEqual((int)s[6], foam.Points, "points, frame " + f);
                if (!verts.TryGetValue(f, out var vl)) continue;
                var ind = inds[f];
                for (int i = 0; i < foam.Indices; i++) Assert.AreEqual((int)ind[2 + i], foam.Idx[i], $"index {i}, frame {f}");
                foreach (var r in vl)
                {
                    int k = (int)r[2];
                    var got = new double[] { foam.Pos[k * 3], foam.Pos[k * 3 + 2], foam.A[k * 4], foam.A[k * 4 + 1], foam.A[k * 4 + 2], foam.A[k * 4 + 3],
                        foam.B[k * 4], foam.B[k * 4 + 1], foam.B[k * 4 + 2], foam.B[k * 4 + 3] };
                    for (int c = 0; c < got.Length; c++)
                        Assert.IsTrue(Near(got[c], r[3 + c]), $"vertex {k} field {c}: {got[c]} vs {r[3 + c]}, frame {f}");
                }
            }
        }

        [Test]
        public void FoilSprayMatchesWakeJs()
        {
            var (_, rows) = Golden.Load("FoilSpray");
            var spray = new FoilSpray(small: true, new Mulberry32(777), EnvLookData.SprayRate);
            double fl = Math.Sqrt(0.96 * 0.96 + 0.28 * 0.28);
            var fwd = new V3(0.96 / fl, 0, 0.28 / fl);
            var stb = new V3(-fwd.z, 0, fwd.x);
            double t = 0;
            int fr = 0;
            for (int f = 0; f < 120; f++)
            {
                double dt = 1.0 / 60 + (f % 3) * 0.002;
                t += dt;
                double speed = 3 + f * 0.09;
                var vel = new V3(fwd.x * speed + stb.x * 0.3, 0, fwd.z * speed + stb.z * 0.3);
                double ventS = f >= 40 && f < 70 ? 1 - (f - 40) / 30.0 : 0;
                int before = spray.Emitted;
                spray.Begin(dt, t, speed, Math.Min(1, f / 80.0), f == 100, fwd, stb, vel);
                spray.Pierce(0, new V3(speed * t + 0.5, -0.01 + 0.03 * Math.Sin(f * 0.3), 0.8), 0.9, false, ventS);   // pSM0 (stbd main)
                spray.Pierce(1, new V3(speed * t - 2.1, 0.02, -0.4), 0.6, true, 0);                                    // pPR0 (port rudder)
                spray.End();
                var r = rows[fr++];
                Assert.AreEqual(0, (int)r[0]); Assert.AreEqual(f, (int)r[1]);
                Assert.AreEqual((int)r[5], spray.Emitted - before, "emitted, frame " + f);
                Assert.AreEqual((int)r[6], spray.Live, "live, frame " + f);
            }
            for (; fr < rows.Count; fr++)
            {
                var r = rows[fr];
                int i = (int)r[1];
                var got = new double[] { spray.Pos[i * 3], spray.Pos[i * 3 + 1], spray.Pos[i * 3 + 2], spray.Vel[i * 3], spray.Vel[i * 3 + 1], spray.Vel[i * 3 + 2],
                    spray.Prm[i * 4], spray.Prm[i * 4 + 1], spray.Prm[i * 4 + 2], spray.Prm[i * 4 + 3] };
                for (int c = 0; c < got.Length; c++) Assert.IsTrue(Near(got[c], r[2 + c]), $"slot {i} field {c}: {got[c]} vs {r[2 + c]}");
            }
        }
    }
}
