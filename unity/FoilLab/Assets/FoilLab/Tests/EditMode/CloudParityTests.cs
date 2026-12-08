// CloudParityTests.cs — FwClouds.cs against clouds.js makeClouds run with three r160 (unity/tools/extract_fw.mjs ->
// gen_clouds.py -> Golden/Clouds.txt): every cluster mesh's vertex count and five sample vertices (position, normal, aH)
// at both detail levels, every cluster's drifted position at t = 0 and t = 1234.5 s, and CLOUD_U (the godrays' cloud
// ellipsoids) at t = 1234.5 s. Web frame, float32 as three's
// attributes; 1e-3 m / 1e-5 tolerances (Math.Sin may differ from V8's in the last bit before the float32 rounding).
using System.Globalization;
using System.IO;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class CloudParityTests
    {
        static double[] Nums(string line, int from)
        {
            var p = line.Split(' '); var o = new double[p.Length - from];
            for (int i = from; i < p.Length; i++) o[i - from] = double.Parse(p[i], CultureInfo.InvariantCulture);
            return o;
        }

        [Test]
        public void FieldMatchesCloudsJs()
        {
            var lines = File.ReadAllLines(Path.Combine(Golden.Dir, "Clouds.txt"));
            int meshes = 0, verts = 0, positions = 0;
            double t = 0;
            int cluster = 0, occN = -1, occ = 0;
            float[] pos = null, nrm = null, h = null;
            foreach (var line in lines)
            {
                if (line.StartsWith("M "))
                {
                    var p = line.Split(' ');
                    bool lite = p[1] == "1"; cluster = int.Parse(p[2]); int n = int.Parse(p[3]);
                    FwClouds.BuildCluster(cluster, lite, out pos, out nrm, out h);
                    Assert.That(h.Length, Is.EqualTo(n), line);
                    meshes++;
                }
                else if (line.StartsWith("V "))
                {
                    var v = Nums(line, 1); int k = (int)v[0];
                    for (int a = 0; a < 3; a++)
                    {
                        Assert.That(pos[k * 3 + a], Is.EqualTo(v[1 + a]).Within(1e-3), $"cluster {cluster} vertex {k} pos");
                        Assert.That(nrm[k * 3 + a], Is.EqualTo(v[4 + a]).Within(1e-5), $"cluster {cluster} vertex {k} normal");
                    }
                    Assert.That(h[k], Is.EqualTo(v[7]).Within(1e-5), $"cluster {cluster} vertex {k} aH");
                    verts++;
                }
                else if (line.StartsWith("O ")) occN = int.Parse(line.Substring(2));
                else if (line.StartsWith("C ") || line.StartsWith("R "))
                {
                    var v = Nums(line, 1);
                    Assert.That(FwClouds.Occluder(occ, false, 1234.5, out var ce, out var ra), Is.True, "occluder " + occ);
                    var q = line[0] == 'C' ? new[] { ce.x, ce.y, ce.z, 0.9 } : new[] { ra.x, ra.y, ra.z };
                    for (int a = 0; a < q.Length; a++) Assert.That(q[a], Is.EqualTo(v[a]).Within(1e-6), line);
                    if (line[0] == 'R') occ++;
                }
                else if (line.StartsWith("T ")) { t = double.Parse(line.Substring(2), CultureInfo.InvariantCulture); cluster = 0; }
                else if (line.StartsWith("P "))
                {
                    var v = Nums(line, 1); var q = FwClouds.ClusterPosition(cluster, t);
                    Assert.That(q.x, Is.EqualTo(v[0]).Within(1e-6)); Assert.That(q.y, Is.EqualTo(v[1]).Within(1e-6)); Assert.That(q.z, Is.EqualTo(v[2]).Within(1e-6));
                    cluster++; positions++;
                }
            }
            Assert.That(meshes, Is.EqualTo(2 * FwClouds.ClusterCount));
            Assert.That(positions, Is.EqualTo(2 * FwClouds.ClusterCount));
            Assert.That(verts, Is.GreaterThan(0));
            Assert.That(occ, Is.EqualTo(occN));
            Assert.That(FwClouds.Occluder(occN, false, 0, out _, out _), Is.False, "uCloudN");
        }
    }
}
