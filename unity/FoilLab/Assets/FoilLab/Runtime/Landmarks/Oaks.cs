// Oaks.cs — California coast-range vegetation from boxes: round-crowned live oaks (trunk + two-box crown) and low scrub, on land within a rect,
// biased to hollows and slopes by a seeded keep probability. Replaces the bake's conifers on SF Bay. World metres are real x 0.7.
using System.Collections.Generic;
using UnityEngine;

namespace FoilLab
{
    public static class OakMesh
    {
        static readonly Color Trunk = new Color(0.05f, 0.035f, 0.025f, 1);
        static readonly Color[] Crown = { new Color(0.035f, 0.07f, 0.03f, 1), new Color(0.05f, 0.085f, 0.035f, 1), new Color(0.07f, 0.09f, 0.04f, 1) };   // dark green to dry olive
        static readonly Color Scrub = new Color(0.10f, 0.11f, 0.05f, 1);

        public static Mesh Build(TerrainQueries q, double x0, double x1, double z0, double z1, int seed, int maxTrees, double minShoreInland = -25, double maxH = 450)
        {
            var k = new MeshKit(); var rng = new System.Random(seed);
            var pts = ShoreScatter.Scatter(q, x0, x1, z0, z1, seed, maxTrees, step: 55, nearLand: -2000, nearWater: minShoreInland, keep: 0.55);
            foreach (var p in pts)
            {
                float y = (float)q.HeightAt(p.X, p.Z); if (y > maxH) continue;
                if (rng.NextDouble() < 0.4)   // scrub: one low wide box
                {
                    float w = (1.5f + 1.5f * p.Scale) * 0.7f;
                    k.BoxYaw(new Vector3(p.X, y + w * 0.3f, p.Z), p.Yaw, new Vector3(w, w * 0.3f, w * 0.8f), Scrub);
                    continue;
                }
                float h = (6 + 4 * p.Scale) * 0.7f, cw = (4 + 2.5f * p.Scale) * 0.7f; var col = Crown[rng.Next(Crown.Length)];
                k.BoxYaw(new Vector3(p.X, y + h * 0.2f, p.Z), p.Yaw, new Vector3(0.35f, h * 0.2f, 0.35f), Trunk);
                k.BoxYaw(new Vector3(p.X, y + h * 0.55f, p.Z), p.Yaw, new Vector3(cw * 0.5f, h * 0.25f, cw * 0.5f), col);
                k.BoxYaw(new Vector3(p.X, y + h * 0.85f, p.Z), p.Yaw + 0.7f, new Vector3(cw * 0.35f, h * 0.15f, cw * 0.35f), col);
            }
            return k.ToMesh("oaks");
        }
    }
}
