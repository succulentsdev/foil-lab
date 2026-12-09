// TerrainParityTests.cs — the createTerrain() bake as TerrainBake reads it (every array's FNV-1a hash, counts and
// materials against Golden/TerrainBake-<quality>.txt, written by unity/tools/extract_terrain.mjs from the same run), and
// TerrainQueries against terrain.js's own heightAt / isWater / distanceToShore / beachAt (Golden/TerrainQueries.txt).
// Regenerate both after a terrain.js change:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_terrain.mjs [high|low]
using System;
using System.Globalization;
using System.IO;
using NUnit.Framework;
using UnityEngine;

namespace FoilLab.Tests
{
    public class TerrainParityTests
    {
        static string Baked(string name) => Path.Combine(Golden.Dir, "..", "..", "..", "Data", "Baked", name);

        [TestCase("high")]
        [TestCase("low")]
        public void BakeReadsEveryArrayAsWritten(string quality) =>
            Check(Path.Combine("terrain", $"terrain-{quality}.bytes"), $"TerrainBake-{quality}.txt", quality);

        // extract_landmarks.mjs: landmarks.js and buoys.js bakes (fltb v2: per-mesh extra JSON, textures, root JSON)
        [TestCase("landmarks-high", "LandmarksBake-high.txt")]
        [TestCase("landmarks-low", "LandmarksBake-low.txt")]
        [TestCase("buoys-high", "BuoysBake-high.txt")]
        [TestCase("buoys-low", "BuoysBake-low.txt")]
        public void LandmarkBakesReadAsWritten(string name, string golden) =>
            Check(Path.Combine("landmarks", name + ".bytes"), golden, name);

        // extract_boat.mjs: boat.js's static Hobie geometry (fltb v2), read by BoatBakeView
        [Test]
        public void BoatBakeReadsAsWritten() =>
            Check(Path.Combine("boat", "boat-hobie.bytes"), "BoatBake-hobie.txt", "hobie");

        static void Check(string bakePath, string goldenName, string tag)
        {
            var b = TerrainBake.Read(File.ReadAllBytes(Baked(bakePath)), j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            var lines = File.ReadAllLines(Path.Combine(Golden.Dir, goldenName));
            Assert.AreEqual(tag, b.Quality);
            var total = lines[1].Split(' ');   // "# total bytes N fnv H"
            Assert.AreEqual(int.Parse(total[3]), b.RawLength, "decompressed length");
            Assert.AreEqual(uint.Parse(total[5]), b.RawHash, "decompressed stream hash");

            int k = 0, mats = 0, texs = 0;
            for (int li = 2; li < lines.Length; li++)
            {
                var line = lines[li];
                if (line.StartsWith("texture "))
                {   // texture <name> WxHxC fnv
                    var tt = line.Split(' '); var tx = b.Textures[texs++];
                    Assert.AreEqual($"{tx.Width}x{tx.Height}x{tx.Channels}", tt[2], "texture " + tx.Name);
                    Assert.AreEqual(uint.Parse(tt[3]), TerrainBake.Fnv(tx.Data, 0, tx.Data.Length), "texture " + tx.Name);
                    continue;
                }
                if (line.StartsWith("root ")) { Assert.AreEqual(line.Substring(5), b.Root, "root JSON"); continue; }
                if (line.StartsWith("material "))
                {
                    var info = b.Materials[mats];
                    Assert.AreEqual(line.Substring(9), info.json, $"material {mats}");
                    StringAssert.Contains("\"type\":\"" + info.type + "\"", info.json);
                    mats++;
                    continue;
                }
                var t = line.Split(' ');
                var m = b.Meshes[k++];
                Assert.AreEqual(t[0], m.Name);
                Assert.AreEqual(int.Parse(t[1]), (int)m.Kind, m.Name);
                int p = 3, a = 0;
                for (; t[p] != "|"; p++, a++)
                {
                    var f = t[p].Split(':');   // name:type:itemSize:count:fnv
                    var at = m.Attrs[a];
                    Assert.AreEqual(f[0], at.Name, m.Name);
                    Assert.AreEqual(int.Parse(f[1]), (int)at.Type, m.Name + " " + at.Name);
                    Assert.AreEqual(int.Parse(f[2]), at.ItemSize, m.Name + " " + at.Name);
                    Assert.AreEqual(int.Parse(f[3]), at.Count, m.Name + " " + at.Name);
                    Assert.AreEqual(uint.Parse(f[4]), TerrainBake.Fnv(at.Data), m.Name + " " + at.Name);
                }
                Assert.AreEqual(a, m.Attrs.Count, m.Name + " attribute count");
                var ix = t[p + 1].Split(':');   // index:count:fnv
                Assert.AreEqual(int.Parse(ix[1]), m.Index?.Length ?? 0, m.Name + " index count");
                Assert.AreEqual(uint.Parse(ix[2]), TerrainBake.Fnv(b.IndexAsBaked(m)), m.Name + " index");
                if (m.Kind == TerrainBake.Kind.Instanced)
                {
                    var inst = t[p + 3].Split(':');   // inst:count:fnvM:fnvC
                    Assert.AreEqual(int.Parse(inst[1]), m.InstanceCount, m.Name);
                    Assert.AreEqual(uint.Parse(inst[2]), TerrainBake.Fnv(m.InstanceMatrix), m.Name + " instance matrices");
                    Assert.AreEqual(uint.Parse(inst[3]), TerrainBake.Fnv(m.InstanceColor), m.Name + " instance colours");
                }
                if (b.Version >= 2) Assert.AreEqual(line.Substring(line.LastIndexOf("| ", System.StringComparison.Ordinal) + 2), m.Extra, m.Name + " extra");
            }
            Assert.AreEqual(b.Meshes.Count, k, "mesh count");
            Assert.AreEqual(b.Materials.Count, mats, "material count");
            Assert.AreEqual(b.Textures.Count, texs, "texture count");
        }

        [Test]
        public void QueriesMatchTerrainJs()
        {
            int Dem(string n, out byte[] rgba) { rgba = EnvironmentView.DecodeShorePng(File.ReadAllBytes(Baked(n))); return (int)Math.Round(Math.Sqrt(rgba.Length / 4)); }
            int wn = Dem("cda-near.png.bytes", out var near), wm = Dem("cda-mid.png.bytes", out var mid), wf = Dem("cda-far.png.bytes", out var far);
            Assert.AreEqual(1024, wn); Assert.AreEqual(1024, wm); Assert.AreEqual(512, wf);
            var shore = new ShoreField(EnvironmentView.DecodeShorePng(File.ReadAllBytes(Baked("shore-field.png.bytes"))), ShoreField.ReadSdf(File.ReadAllBytes(Baked("shore-sdf.bin.bytes"))));
            var q = new TerrainQueries(near, wn, mid, wm, far, wf, shore);
            int n = 0;
            foreach (var line in File.ReadAllLines(Path.Combine(Golden.Dir, "TerrainQueries.txt")))
            {
                if (line.StartsWith("#")) continue;
                var v = Array.ConvertAll(line.Split(' '), s => double.Parse(s, CultureInfo.InvariantCulture));
                double x = v[0], z = v[1];
                // same float32 storage and double arithmetic as the web: equal to rounding noise
                Assert.AreEqual(v[2], q.HeightAt(x, z), 1e-9 * Math.Max(1, Math.Abs(v[2])), $"heightAt({x}, {z})");
                Assert.AreEqual(v[3] != 0, q.IsWater(x, z), $"isWater({x}, {z})");
                Assert.AreEqual(v[4], q.DistanceToShore(x, z), 1e-9 * Math.Max(1, Math.Abs(v[4])), $"distanceToShore({x}, {z})");
                Assert.AreEqual(v[5], q.BeachAt(x, z), 1e-9, $"beachAt({x}, {z})");
                n++;
            }
            Assert.AreEqual(700, n);
        }
    }
}
