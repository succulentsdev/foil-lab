// Town.cs — lakeside villages and groves from boxes: terracotta-roofed houses, cypress, and a castle. Each town is a disc on land near the
// shore (signed shore distance inside [-maxInland, -minInland]), filled by seeded rejection sampling so it never lands in water or on the cliffs.
// World metres are real x 0.7. Web frame, merged through MeshKit.
using System.Collections.Generic;
using UnityEngine;

namespace FoilLab
{
    public static class TownMesh
    {
        public struct Town { public Vector2 Centre; public float Radius; public int Count, Seed; }

        static readonly Color[] Walls = { new Color(0.55f, 0.45f, 0.30f, 1), new Color(0.60f, 0.40f, 0.22f, 1), new Color(0.50f, 0.47f, 0.40f, 1), new Color(0.62f, 0.52f, 0.34f, 1) };
        static readonly Color Roof = new Color(0.30f, 0.065f, 0.035f, 1), Cypress = new Color(0.018f, 0.05f, 0.025f, 1), Stone = new Color(0.46f, 0.43f, 0.37f, 1);

        /// <summary>Points on land in the disc, shore distance in [-maxInland, -minInland], ground at most maxH (world m). At most count; fewer if the disc is mostly water.</summary>
        public static List<Vector2> Sites(TerrainQueries q, Town t, float minInland, float maxInland, float maxH)
        {
            var rng = new System.Random(t.Seed); var pts = new List<Vector2>();
            for (int tries = 0; tries < t.Count * 30 && pts.Count < t.Count; tries++)
            {
                double a = rng.NextDouble() * 6.2832, r = t.Radius * System.Math.Sqrt(rng.NextDouble());
                double x = t.Centre.x + r * System.Math.Cos(a), z = t.Centre.y + r * System.Math.Sin(a);
                if (q.IsWater(x, z)) continue;
                double d = q.DistanceToShore(x, z);
                if (d > -minInland || d < -maxInland || q.HeightAt(x, z) > maxH) continue;
                pts.Add(new Vector2((float)x, (float)z));
            }
            return pts;
        }

        /// <summary>Houses 7-12 m x 8-14 m x 6-10 m (real) with a dark terracotta roof slab, random heading, standing on the DEM.</summary>
        public static Mesh Houses(TerrainQueries q, IReadOnlyList<Town> towns)
        {
            var k = new MeshKit(); var rng = new System.Random(77);
            foreach (var t in towns)
                foreach (var p in Sites(q, t, 8, 220, 80))
                {
                    float w = (7 + 5 * (float)rng.NextDouble()) * 0.7f, l = (8 + 6 * (float)rng.NextDouble()) * 0.7f, h = (6 + 4 * (float)rng.NextDouble()) * 0.7f, yaw = (float)rng.NextDouble() * 6.2832f;
                    float gy = (float)q.HeightAt(p.x, p.y) - 0.3f;
                    k.BoxYaw(new Vector3(p.x, gy + h * 0.5f, p.y), yaw, new Vector3(w * 0.5f, h * 0.5f, l * 0.5f), Walls[rng.Next(Walls.Length)]);
                    k.BoxYaw(new Vector3(p.x, gy + h + 0.5f, p.y), yaw, new Vector3(w * 0.5f + 0.5f, 0.5f, l * 0.5f + 0.5f), Roof);
                }
            return k.ToMesh("houses");
        }

        /// <summary>Cypress: three stacked boxes tapering to a point, 12-20 m tall (real).</summary>
        public static Mesh Cypresses(TerrainQueries q, IReadOnlyList<Town> groves)
        {
            var k = new MeshKit(); var rng = new System.Random(5);
            foreach (var t in groves)
                foreach (var p in Sites(q, t, 12, 320, 120))
                {
                    float h = (12 + 8 * (float)rng.NextDouble()) * 0.7f, w = 2.6f * 0.7f, y = (float)q.HeightAt(p.x, p.y) - 0.3f;
                    for (int i = 0; i < 3; i++)
                    {
                        float sh = h * (i == 0 ? 0.45f : i == 1 ? 0.35f : 0.2f), ww = w * (1f - 0.35f * i);
                        k.BoxYaw(new Vector3(p.x, y + sh * 0.5f, p.y), 0, new Vector3(ww * 0.5f, sh * 0.5f, ww * 0.5f), Cypress);
                        y += sh;
                    }
                }
            return k.ToMesh("cypress");
        }

        /// <summary>Olives: low rounded silver-green crowns (5-7 m real) on the terraced slopes above the villages.</summary>
        public static Mesh Olives(TerrainQueries q, IReadOnlyList<Town> groves)
        {
            var k = new MeshKit(); var rng = new System.Random(11); var leaf = new Color(0.075f, 0.095f, 0.05f, 1); var bark = new Color(0.05f, 0.04f, 0.03f, 1);
            foreach (var t in groves)
                foreach (var p in Sites(q, t, 40, 600, 220))
                {
                    float h = (4.5f + 2.5f * (float)rng.NextDouble()) * 0.7f, w = h * 0.75f, y = (float)q.HeightAt(p.x, p.y) - 0.2f, yaw = (float)rng.NextDouble() * 6.2832f;
                    k.BoxYaw(new Vector3(p.x, y + h * 0.2f, p.y), yaw, new Vector3(0.25f, h * 0.2f, 0.25f), bark);
                    k.BoxYaw(new Vector3(p.x, y + h * 0.65f, p.y), yaw, new Vector3(w * 0.5f, h * 0.3f, w * 0.5f), leaf);
                }
            return k.ToMesh("olives");
        }

        /// <summary>Scaliger Castle, Malcesine: a walled courtyard 90 x 50 m on a rock, four corner towers, and the 33 m keep (all x 0.7), long axis along yaw.</summary>
        public static Mesh Castle(TerrainQueries q, Vector2 at, float yaw)
        {
            var k = new MeshKit(); float gy = (float)q.HeightAt(at.x, at.y) - 1f, s = 0.7f;
            Vector3 P(float lx, float ly, float lz) { float c = Mathf.Cos(yaw), sn = Mathf.Sin(yaw); return new Vector3(at.x + (lx * c - lz * sn) * s, gy + ly * s, at.y + (lx * sn + lz * c) * s); }
            Vector3 H(float x, float y, float z) => new Vector3(x * s, y * s, z * s);
            k.BoxYaw(P(0, 3, 0), yaw, H(48, 3, 28), Stone);                                                    // rock plinth
            foreach (var (cx, cz, hx, hz) in new[] { (0f, 24f, 45f, 1.2f), (0f, -24f, 45f, 1.2f), (45f, 0f, 1.2f, 24f), (-45f, 0f, 1.2f, 24f) })
                k.BoxYaw(P(cx, 11, cz), yaw, H(hx, 5, hz), Stone);                                              // curtain walls, 10 m
            foreach (var (cx, cz) in new[] { (45f, 24f), (-45f, 24f), (45f, -24f), (-45f, -24f) })
            {
                k.BoxYaw(P(cx, 15, cz), yaw, H(4.5f, 9, 4.5f), Stone);                                           // corner towers, 18 m
                k.BoxYaw(P(cx, 25, cz), yaw, H(5.4f, 1.2f, 5.4f), Roof);
            }
            k.BoxYaw(P(-25, 22, 0), yaw, H(6.5f, 16.5f, 6.5f), Stone);                                          // the keep (mastio), 33 m
            k.BoxYaw(P(-25, 39.5f, 0), yaw, H(7.6f, 1.6f, 7.6f), Roof);
            k.BoxYaw(P(10, 14, 0), yaw, H(20, 6, 10), Walls[0]);                                                // courtyard buildings
            return k.ToMesh("scaliger castle");
        }
    }
}
