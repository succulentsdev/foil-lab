// Piers.cs — timber piers: a plank deck on piles, reaching from the shore out over the water (web frame; see MeshKit).
using System.Collections.Generic;
using UnityEngine;

namespace FoilLab
{
    public static class PierMesh
    {
        public struct Pier { public Vector2 Start, Dir; public float Length; }   // Start: shore point (web x, z); Dir: unit, toward the water

        const float DeckY = 1.0f, DeckThick = 0.15f, DeckWidth = 1.7f, PileSize = 0.22f, PileSpacing = 3.2f, PileBottom = -1.6f;   // world metres (real size x 0.7)
        static readonly Color Plank = new Color(0.20f, 0.12f, 0.06f, 1), Pile = new Color(0.07f, 0.045f, 0.03f, 1);

        /// <summary>Walk from (x, z) along (dx, dz) to the first water cell; the pier starts one metre inland of it and runs length m out.
        /// Null if the walk reaches no water within 400 m or the start is already water.</summary>
        public static Pier? FromShore(TerrainQueries q, double x, double z, double dx, double dz, float length)
        {
            if (q.IsWater(x, z)) return null;
            for (double t = 0; t < 400; t += 1)
                if (q.IsWater(x + dx * t, z + dz * t))
                {
                    double s = t - 1;
                    return new Pier { Start = new Vector2((float)(x + dx * s), (float)(z + dz * s)), Dir = new Vector2((float)dx, (float)dz), Length = length };
                }
            return null;
        }

        public static Mesh Build(TerrainQueries q, IReadOnlyList<Pier> piers)
        {
            var k = new MeshKit();
            foreach (var p in piers)
            {
                float yaw = Mathf.Atan2(p.Dir.y, p.Dir.x);
                var mid = p.Start + p.Dir * (p.Length * 0.5f);
                k.BoxYaw(new Vector3(mid.x, DeckY - DeckThick * 0.5f, mid.y), yaw, new Vector3(p.Length * 0.5f, DeckThick * 0.5f, DeckWidth * 0.5f), Plank);
                for (float d = 0.5f; d <= p.Length; d += PileSpacing)
                    for (int side = -1; side <= 1; side += 2)
                    {
                        var at = p.Start + p.Dir * d + new Vector2(-p.Dir.y, p.Dir.x) * (DeckWidth * 0.5f - PileSize) * side;
                        float top = DeckY, bot = Mathf.Min(PileBottom, (float)q.HeightAt(at.x, at.y) - 0.3f);   // always reach the ground
                        k.BoxYaw(new Vector3(at.x, (top + bot) * 0.5f, at.y), yaw, new Vector3(PileSize * 0.5f, (top - bot) * 0.5f, PileSize * 0.5f), Pile);
                    }
            }
            return k.ToMesh("piers");
        }
    }
}
