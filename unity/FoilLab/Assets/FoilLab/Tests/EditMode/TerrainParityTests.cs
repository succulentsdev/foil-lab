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

        // extract_class_boats.mjs: classBoats.js's nine models (fltb v2 + node tree and tracks), read by ClassBoatView
        [TestCase("hobie16")] [TestCase("nacra17")] [TestCase("ilca")] [TestCase("49er")] [TestCase("skiff18")]
        [TestCase("imoca")] [TestCase("ac75")] [TestCase("ac50")] [TestCase("jclass")]
        public void ClassBakeReadsAsWritten(string id)
        {
            Check(Path.Combine("boat", $"class-{id}.bytes"), $"ClassBake-{id}.txt", id);
            var b = TerrainBake.Read(File.ReadAllBytes(Baked(Path.Combine("boat", $"class-{id}.bytes"))), j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            var root = JsonUtility.FromJson<ClassRoot>(b.Root);
            Assert.Greater(root.nodes.Length, 1, "node tree");
            Assert.AreEqual(-1, root.nodes[0].parent);
            for (int i = 1; i < root.nodes.Length; i++) { Assert.That(root.nodes[i].parent, Is.InRange(0, i - 1), "parents come first"); Assert.AreEqual(16, root.nodes[i].rest.Length); }
            bool side = false;
            foreach (var t in root.tracks)
            {
                Assert.That(t.node, Is.InRange(1, root.nodes.Length - 1)); Assert.AreEqual(t.xs.Length, t.ms.Length);
                foreach (var m in t.ms) Assert.AreEqual(16, m.Length);
                side |= t.driver == "D";
            }
            if (side) Assert.Greater(root.tau, 0.05f, "crew side smoothing");
            foreach (var e in b.Meshes) Assert.That(JsonUtility.FromJson<ClassExtra>(e.Extra).node, Is.InRange(0, root.nodes.Length - 1), e.Name);
        }
        // 7d-2d: FantasyWinds.cs is a hand port of each map's windField(); every golden sample (x z t -> speed direction turbulence updraft drag) must come back
        [TestCase("bioluminescent-trench", 2400)] [TestCase("sunken-megacity", 2880)] [TestCase("cloud-sea", 3000)] [TestCase("volcanic-caldera", 2600)] [TestCase("antarctic-labyrinth", 2880)]
        [TestCase("flooded-canopy", 1600)] [TestCase("prismatic-salt-flats", 3000)] [TestCase("astral-coral-reverie", 2600)] [TestCase("clockwork-lotus", 2400)] [TestCase("chromatic-mirage", 2600)]
        public void FantasyWindMatchesWeb(string id, double tile)
        {
            var wp = Baked(Path.Combine("fantasy", $"fantasy-{id}-wind.json"));
            var f = FantasyWinds.Create(id, File.Exists(wp) ? File.ReadAllText(wp) : null, tile);
            Assert.IsNotNull(f, id);
            var ci = CultureInfo.InvariantCulture; int n = 0;
            foreach (var line in File.ReadAllLines(Path.Combine(Golden.Dir, $"FantasyWind-{id}.txt")))
            {
                if (line.StartsWith("#") || line.Trim().Length == 0) continue;
                var q = line.Split(' '); var v = new double[q.Length]; for (int i = 0; i < q.Length; i++) v[i] = double.Parse(q[i], ci);
                var r = f(v[0], v[1], v[2]);
                Assert.AreEqual(v[3], r.speed, 1e-6, $"{id} speed @{line}"); Assert.AreEqual(v[4], r.direction, 1e-6, $"{id} direction @{line}");
                Assert.AreEqual(v[5], r.turbulence, 1e-6, $"{id} turbulence @{line}"); Assert.AreEqual(v[6], r.updraft, 1e-6, $"{id} updraft @{line}");
                if (v.Length > 7) Assert.AreEqual(v[7], r.drag, 1e-6, $"{id} drag @{line}");
                n++;
            }
            Assert.Greater(n, 100, id);
        }
        [Serializable] sealed class FantasyMetaProbe { public FantasyParticlesMeta particles; public FantasyTrailMeta trail; }
        // extract_fantasy.mjs (7d): each fantasy map's tile as buildScene() builds it, fx options in the material extras, metadata beside it
        [TestCase("bioluminescent-trench")] [TestCase("sunken-megacity")] [TestCase("cloud-sea")] [TestCase("volcanic-caldera")] [TestCase("antarctic-labyrinth")]
        [TestCase("flooded-canopy")] [TestCase("prismatic-salt-flats")] [TestCase("astral-coral-reverie")] [TestCase("clockwork-lotus")] [TestCase("chromatic-mirage")]
        public void FantasyBakeReadsAsWritten(string id)
        {
            Check(Path.Combine("fantasy", $"fantasy-{id}.bytes"), $"Fantasy-{id}.txt", id);
            var meta = File.ReadAllText(Baked(Path.Combine("fantasy", $"fantasy-{id}.json")));
            StringAssert.Contains($"\"id\":\"{id}\"", meta);
            StringAssert.Contains("\"atmosphere\"", meta);
            StringAssert.Contains("\"waterUniforms\"", meta);
            StringAssert.Contains("\"w\":[{\"n\":\"uDeep\"", meta);   // the water's resolved uniforms
            StringAssert.Contains("\"u\":[{\"n\":\"uSunDir\"", meta);   // the resolved sky / light / fog uniforms
            var fb = TerrainBake.Read(File.ReadAllBytes(Baked(Path.Combine("fantasy", $"fantasy-{id}.bytes"))), j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            Assert.Greater(fb.Materials.Count, 0);
            foreach (var mi in fb.Materials) { StringAssert.Contains("\"feat\":", mi.json); StringAssert.Contains("\"color\":[", mi.json); }
            Assert.Greater(File.ReadAllLines(Path.Combine(Golden.Dir, $"FantasyWind-{id}.txt")).Length, 100, "wind samples");
            StringAssert.Contains("\"animFrames\":48", meta);
            if (id == "cloud-sea") { int an = 0; foreach (var me in fb.Meshes) if (me.Extra != null && me.Extra.Contains("\"anim\":[")) an++; Assert.Greater(an, 50, "sampled animation of the sky islands"); }
            var fm = JsonUtility.FromJson<FantasyMetaProbe>(meta);
            Assert.Greater(fm.particles.count, 0, "particles"); Assert.Greater(fm.trail.life, 0f, "trail");
        }
        // extract_boat_manifest.mjs: the .glb boats' manifest as GlbBoatView reads it
        [Test]
        public void GlbBoatManifestParses()
        {
            var m = JsonUtility.FromJson<GlbManifest>(File.ReadAllText(Baked(Path.Combine("boat", "glb-boats.json"))));
            Assert.AreEqual(9, m.boats.Length);
            foreach (var b in m.boats) { Assert.IsNotEmpty(b.slug); Assert.IsNotEmpty(b.classId); StringAssert.EndsWith("model.glb", b.model); Assert.GreaterOrEqual(b.waterlineY, 0f); }
            Assert.AreEqual(1.3f, System.Array.Find(m.boats, b => b.classId == "jclass").waterlineY, 1e-6f, "BOAT_CLASSES jclass hull.glbWaterlineY");
        }
        [System.Serializable] sealed class GlbEntry { public string slug, classId, model; public float waterlineY; }
        [System.Serializable] sealed class GlbManifest { public GlbEntry[] boats; }
        [System.Serializable] sealed class ClassNode { public int parent; public float[] rest; }
        [System.Serializable] sealed class ClassTrack { public int node; public string driver; public float[] xs; public float[][] ms; }
        [System.Serializable] sealed class ClassRoot { public ClassNode[] nodes; public ClassTrack[] tracks; public float tau; }
        [System.Serializable] sealed class ClassExtra { public int node; }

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

        // ?lake=<id>: the area's own DEMs, no shore field (areas.js non-CdA), same arithmetic as terrain.js
        [TestCase("tahoe")] [TestCase("sfbay")] [TestCase("garda")] [TestCase("hoodriver")]
        public void LakeQueriesMatchTerrainJs(string lake)
        {
            int Dem(string n, out byte[] rgba) { rgba = EnvironmentView.DecodeShorePng(File.ReadAllBytes(Baked(Path.Combine("areas", $"{lake}-{n}.png.bytes")))); return (int)Math.Round(Math.Sqrt(rgba.Length / 4)); }
            int wn = Dem("near", out var near), wm = Dem("mid", out var mid), wf = Dem("far", out var far);
            var q = new TerrainQueries(near, wn, mid, wm, far, wf, null);
            int n = 0;
            foreach (var line in File.ReadAllLines(Path.Combine(Golden.Dir, $"TerrainQueries-{lake}.txt")))
            {
                if (line.StartsWith("#")) continue;
                var v = Array.ConvertAll(line.Split(' '), s => double.Parse(s, CultureInfo.InvariantCulture));
                Assert.AreEqual(v[2], q.HeightAt(v[0], v[1]), 1e-9 * Math.Max(1, Math.Abs(v[2])), $"{lake} heightAt({v[0]}, {v[1]})");
                Assert.AreEqual(v[3] != 0, q.IsWater(v[0], v[1]), $"{lake} isWater({v[0]}, {v[1]})");
                Assert.AreEqual(v[4], q.DistanceToShore(v[0], v[1]), 1e-9 * Math.Max(1, Math.Abs(v[4])), $"{lake} distanceToShore({v[0]}, {v[1]})");
                Assert.AreEqual(v[5], q.BeachAt(v[0], v[1]), 1e-9, $"{lake} beachAt({v[0]}, {v[1]})");
                n++;
            }
            Assert.AreEqual(700, n);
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
