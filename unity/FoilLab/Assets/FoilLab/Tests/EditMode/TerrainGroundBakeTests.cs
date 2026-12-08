// TerrainGroundBakeTests.cs — Data/Baked/terrain-ground.bytes against the checksums of what Chrome builds from the
// deployed terrain.js (Golden/TerrainGround.txt): counts, float sums of every attribute (web frame, file order) and an
// index hash. A stale bake (terrain.js changed, bake_terrain.mjs not rerun) fails here.
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class TerrainGroundBakeTests
    {
        [Test]
        public void BakeMatchesTheBrowserBuild()
        {
            var want = new Dictionary<string, string[]>();
            foreach (var l in File.ReadAllLines(Path.Combine(Golden.Dir, "TerrainGround.txt")))
                if (l.Length > 0 && l[0] != '#') { var c = l.Split(' '); want[c[0]] = c; }
            var path = Path.Combine(Golden.Dir, "..", "..", "..", "Data", "Baked", "terrain-ground.bytes");
            using (var gz = new GZipStream(File.OpenRead(path), CompressionMode.Decompress))
            using (var ms = new MemoryStream())
            {
                gz.CopyTo(ms); ms.Position = 0;
                var r = new BinaryReader(ms);
                Assert.AreEqual("FLTG", Encoding.ASCII.GetString(r.ReadBytes(4)));
                Assert.AreEqual(1u, r.ReadUInt32());
                uint n = r.ReadUInt32();
                Assert.AreEqual(want.Count, (int)n, "mesh count");
                for (int k = 0; k < n; k++)
                {
                    string name = Encoding.UTF8.GetString(r.ReadBytes(r.ReadUInt16()));
                    r.ReadByte();
                    int nv = (int)r.ReadUInt32(), ni = (int)r.ReadUInt32();
                    Assert.IsTrue(want.ContainsKey(name), name);
                    var w = want[name];
                    Assert.AreEqual(int.Parse(w[1]), nv, name + " vertices");
                    Assert.AreEqual(int.Parse(w[2]), ni, name + " indices");
                    int[] counts = { nv * 3, nv * 3, nv * 3, nv };
                    for (int a = 0; a < 4; a++)
                    {
                        double s = 0;
                        for (int i = 0; i < counts[a]; i++) s += r.ReadSingle();
                        Assert.AreEqual(double.Parse(w[3 + a], System.Globalization.CultureInfo.InvariantCulture), s, 2e-3 + 1e-9 * System.Math.Abs(s), name + " attribute " + a);
                    }
                    long h = 7;
                    for (int i = 0; i < ni; i++) h = (h * 31 + r.ReadUInt32()) % 1000000007;
                    Assert.AreEqual(long.Parse(w[7]), h, name + " index hash");
                }
            }
        }
    }
}
