using NUnit.Framework;
using UnityEngine;

namespace FoilLab.Tests
{
    public class ShoreBouldersTests
    {
        // 64x64 DEM on all three levels: west half water, east half land at 20 m (decimetres + 200 m offset, 16-bit in R,G; water flag in B)
        static TerrainQueries Synthetic()
        {
            byte[] Dem()
            {
                var b = new byte[64 * 64 * 4];
                for (int j = 0; j < 64; j++)
                    for (int i = 0; i < 64; i++)
                    {
                        int k = (j * 64 + i) * 4, v = i < 32 ? 2000 : 4000;   // (h/0.1 + 2000): 0 m or 200 dm = 20 m geo
                        b[k] = (byte)(v >> 8); b[k + 1] = (byte)(v & 255); b[k + 2] = (byte)(i < 32 ? 255 : 0); b[k + 3] = 255;
                    }
                return b;
            }
            return new TerrainQueries(Dem(), 64, Dem(), 64, Dem(), 64, null);
        }

        // river along x: rows are z (35 m each), water for 20 <= j < 44 (z -420..+420), land either side at 20 m
        static TerrainQueries River()
        {
            byte[] Dem()
            {
                var b = new byte[64 * 64 * 4];
                for (int j = 0; j < 64; j++)
                    for (int i = 0; i < 64; i++)
                    {
                        bool w = j >= 20 && j < 44; int k = (j * 64 + i) * 4, v = w ? 2000 : 4000;
                        b[k] = (byte)(v >> 8); b[k + 1] = (byte)(v & 255); b[k + 2] = (byte)(w ? 255 : 0); b[k + 3] = 255;
                    }
                return b;
            }
            return new TerrainQueries(Dem(), 64, Dem(), 64, Dem(), 64, null);
        }

        [Test]
        public void BridgeSpansBankToBankWithNoPierInTheSpawnLane()
        {
            var q = River();
            var banks = BridgeMesh.Banks(q, Vector2.zero, Vector2.up);   // N-S span through z = 0, water z -420..420
            Assert.IsTrue(banks.HasValue);
            Assert.Less(banks.Value.t0, -420f); Assert.Greater(banks.Value.t1, 420f);
            var ts = BridgeMesh.PierTs(banks.Value.t0, banks.Value.t1, BridgeMesh.Small.MaxSpan, 0f);
            Assert.Greater(ts.Count, 8);
            foreach (var t in ts) Assert.GreaterOrEqual(Mathf.Abs(t), BridgeMesh.LaneClear);
            for (int i = 1; i < ts.Count; i++) Assert.LessOrEqual(ts[i] - ts[i - 1], Mathf.Max(BridgeMesh.Small.MaxSpan, 2 * BridgeMesh.LaneClear) + 0.01f);
            var m = BridgeMesh.Build(q, Vector2.zero, Vector2.up, banks.Value.t0, banks.Value.t1, BridgeMesh.Small, 0f);
            Assert.GreaterOrEqual(m.bounds.max.y, BridgeMesh.Small.DeckTop + BridgeMesh.Small.TrussH - 0.5f);
            Assert.LessOrEqual(m.bounds.min.y, -2.5f);
            Assert.IsNull(BridgeMesh.Banks(q, new Vector2(0, 600), Vector2.up));   // centre on land: no bridge
        }

        [Test]
        public void RotatedBridgeSpansTheSameBanksAsTheAxisAlignedOne()
        {
            var q = River();   // river along x; a bridge at 30 degrees off the z axis is longer by 1/cos(30)
            var axis = new Vector2(Mathf.Sin(30 * Mathf.Deg2Rad), Mathf.Cos(30 * Mathf.Deg2Rad));
            var b = BridgeMesh.Banks(q, Vector2.zero, axis).Value;
            Assert.AreEqual(2 * 420f / Mathf.Cos(30 * Mathf.Deg2Rad), b.t1 - b.t0 - 2 * BridgeMesh.Overrun, 60f);
            var m = BridgeMesh.Build(q, Vector2.zero, axis, b.t0, b.t1, BridgeMesh.BridgeOfTheGods);
            Assert.Greater(m.bounds.size.x, 100f);   // it leans: the bounds grow in x as well as z
        }

        [Test]
        public void GeoFrameRoundTripsOriginAndBearing()
        {
            var g = new GeoFrame(45.676, -121.896, 60);
            Assert.AreEqual(0f, g.ToWeb(45.676, -121.896).magnitude, 1e-3f);
            var onePointKmNorth = g.ToWeb(45.676 + 1.0 / 111.19, -121.896);   // 1 km north
            Assert.AreEqual(700f, onePointKmNorth.magnitude, 5f);              // x 0.7
            Assert.AreEqual(1f, Vector2.Dot(onePointKmNorth.normalized, g.North), 1e-3f);
        }

        [Test]
        public void ScatterKeepsBouldersOnTheLandSideOfTheWaterline()
        {
            var q = Synthetic();
            var pts = ShoreScatter.Scatter(q, -200, 200, -200, 200, 7, 500, step: 2, keep: 1);
            Assert.Greater(pts.Count, 20);
            foreach (var p in pts)
            {
                Assert.IsFalse(q.IsWater(p.X, p.Z));
                double d = q.DistanceToShore(p.X, p.Z);
                Assert.That(d, Is.InRange(-5.0, 0.5));
            }
        }

        [Test]
        public void ScatterIsDeterministicForASeed()
        {
            var q = Synthetic();
            var a = ShoreScatter.Scatter(q, -200, 200, -200, 200, 3, 100, step: 2);
            var b = ShoreScatter.Scatter(q, -200, 200, -200, 200, 3, 100, step: 2);
            Assert.AreEqual(a.Count, b.Count);
            for (int i = 0; i < a.Count; i++) Assert.AreEqual(a[i].X, b[i].X);
        }

        [Test]
        public void MeshHasTwelveVertsPerBoulderAndMirrorsZ()
        {
            var q = Synthetic();
            var pts = new[] { new ShoreScatter.Pt { X = 10, Z = 20, Scale = 1, Yaw = 0 } };
            var m = BoulderMesh.Build(q, pts);
            Assert.AreEqual(12, m.vertexCount);
            Assert.AreEqual(60, m.triangles.Length);
            Assert.Less(m.bounds.center.z, 0f);   // web z = +20 lands at Unity z about -20
        }
    
        [Test]
        public void PierStartsOnLandAndReachesOverWater()
        {
            var q = Synthetic();   // land is east of x = 0, so walk west (dx = -1) from the land side
            var pier = PierMesh.FromShore(q, 100, 0, -1, 0, 40);
            Assert.IsTrue(pier.HasValue);
            Assert.IsFalse(q.IsWater(pier.Value.Start.x, pier.Value.Start.y));
            Assert.IsTrue(q.IsWater(pier.Value.Start.x + pier.Value.Dir.x * 40, pier.Value.Start.y));
            Assert.IsNull(PierMesh.FromShore(q, -100, 0, -1, 0, 40));   // starting in water: no pier
        }

        [Test]
        public void PierMeshIsBoxesWithPilesReachingTheGround()
        {
            var q = Synthetic();
            var m = PierMesh.Build(q, new[] { PierMesh.FromShore(q, 100, 0, -1, 0, 40).Value });
            Assert.AreEqual(0, m.vertexCount % 24);   // 24 verts per box
            Assert.Greater(m.vertexCount / 24, 20);   // deck + piles
            Assert.LessOrEqual(m.bounds.min.y, -1.5f);
            Assert.GreaterOrEqual(m.bounds.max.y, 0.9f);
        }

        [Test]
        public void SuspensionBridgeReachesTowerHeightAndSpansMainPlusSides()
        {
            var q = River();
            var sp = SuspensionMesh.GoldenGate;
            var m = SuspensionMesh.Build(q, Vector2.zero, Vector2.up, sp);
            Assert.AreEqual(sp.TowerH, m.bounds.max.y, 1f);
            Assert.AreEqual(2 * (sp.Main * 0.5f + sp.Side), Mathf.Max(m.bounds.size.x, m.bounds.size.z), 5f);
            Assert.AreEqual(0, m.vertexCount % 24);
        }

        [Test]
        public void SkylineTowersHaveTheirHeightsAndStandOnTheGround()
        {
            var q = River();   // land at 20 m geo = 14 m world south of the river
            var g = new GeoFrame(37.86, -122.345, 100);
            var one = new[] { new SkylineMesh.Tower { Lat = 37.86, Lon = -122.345, Height = 300, Foot = 40, Taper = 4, Colour = Color.white } };
            var m = SkylineMesh.Build(q, g, one);
            Assert.AreEqual(300 * 0.7f, m.bounds.size.y, 1f);
            Assert.AreEqual(0, m.vertexCount % 24);
            var prism = SkylineMesh.Build(q, g, new[] { new SkylineMesh.Tower { Lat = 37.86, Lon = -122.345, Height = 100, Foot = 20, Taper = 0, Colour = Color.white } });
            Assert.AreEqual(100 * 0.7f, prism.bounds.size.y, 0.5f);
        }

        [Test]
        public void GeoFrameDirOfNorthIsNorth()
        {
            var g = new GeoFrame(37.86, -122.345, 100);
            Assert.AreEqual(1f, Vector2.Dot(g.Dir(0), g.North), 1e-4f);
            Assert.AreEqual(0f, Vector2.Dot(g.Dir(90), g.North), 1e-4f);
        }

        [Test]
        public void TownSitesAreOnLandNearTheShoreAndDeterministic()
        {
            var q = River();   // land south of z = 420
            var town = new TownMesh.Town { Centre = new Vector2(0, 470), Radius = 90, Count = 40, Seed = 9 };
            var a = TownMesh.Sites(q, town, 8, 220, 200); var b = TownMesh.Sites(q, town, 8, 220, 200);
            Assert.Greater(a.Count, 10);
            Assert.AreEqual(a.Count, b.Count);
            foreach (var p in a) { Assert.IsFalse(q.IsWater(p.x, p.y)); Assert.That(q.DistanceToShore(p.x, p.y), Is.InRange(-220.0, -8.0)); }
            var water = new TownMesh.Town { Centre = new Vector2(0, 0), Radius = 90, Count = 40, Seed = 9 };
            Assert.AreEqual(0, TownMesh.Sites(q, water, 8, 220, 200).Count);   // a disc in open water gets no houses
        }

        [Test]
        public void TownMeshesAreWholeBoxesAndTheCastleHasItsKeepHeight()
        {
            var q = River();
            var towns = new[] { new TownMesh.Town { Centre = new Vector2(0, 470), Radius = 90, Count = 20, Seed = 3 } };
            Assert.AreEqual(0, TownMesh.Houses(q, towns).vertexCount % 24);
            Assert.AreEqual(0, TownMesh.Cypresses(q, towns).vertexCount % 24);
            Assert.AreEqual(0, TownMesh.Olives(q, towns).vertexCount % 24);
            var c = TownMesh.Castle(q, new Vector2(0, 500), 0f);
            Assert.AreEqual(0, c.vertexCount % 24);
            Assert.AreEqual(27.77f, c.bounds.max.y - (float)q.HeightAt(0, 500), 0.2f);   // keep roof top: (39.5 + 1.6) x 0.7 - 1 above the ground
        }

        [Test]
        public void OaksStandOnLandAndAreDeterministic()
        {
            var q = River();
            var a = OakMesh.Build(q, -400, 400, 420, 1000, 5, 300, maxH: 1000); var b = OakMesh.Build(q, -400, 400, 420, 1000, 5, 300, maxH: 1000);
            Assert.Greater(a.vertexCount, 0); Assert.AreEqual(a.vertexCount, b.vertexCount); Assert.AreEqual(0, a.vertexCount % 24);
            Assert.AreEqual(0, OakMesh.Build(q, -400, 400, -300, 300, 5, 300, maxH: 1000).vertexCount);   // open water: none
        }

        // Unity renders the face whose (b-a)x(c-a) points at the camera: every triangle of a merged box mesh must face away from the box centre.
        static void AssertOutward(Mesh m, Vector3 centre)
        {
            var v = m.vertices; var ix = m.triangles; int bad = 0;
            for (int i = 0; i < ix.Length; i += 3)
            {
                Vector3 a = v[ix[i]], b = v[ix[i + 1]], c = v[ix[i + 2]];
                if (Vector3.Dot(Vector3.Cross(b - a, c - a), (a + b + c) / 3f - centre) <= 0) bad++;
            }
            Assert.AreEqual(0, bad, "triangles facing inward in " + m.name);
        }

        [Test]
        public void BoxesAndBoulderFacesPointOutward()
        {
            var k = new MeshKit(); k.Box(new Vector3(10, 5, -20), Vector3.right, Vector3.up, Vector3.forward, new Vector3(2, 3, 4), Color.white);
            AssertOutward(k.ToMesh("t"), new Vector3(10, 5, 20));   // output is Unity space: z mirrored
            var k2 = new MeshKit(); k2.BoxYaw(new Vector3(3, 2, 7), 0.8f, new Vector3(2, 1, 3), Color.white);
            AssertOutward(k2.ToMesh("t2"), new Vector3(3, 2, -7));
            var q = Synthetic();
            var rocks = new System.Collections.Generic.List<ShoreScatter.Pt> { new ShoreScatter.Pt { X = 100, Z = 100, Scale = 2, Yaw = 0.3f } };
            var bm = BoulderMesh.Build(q, rocks);
            bm.name = "boulder"; AssertOutward(bm, bm.bounds.center);   // an icosahedron is convex, so its centre is inside
        }
}
}




