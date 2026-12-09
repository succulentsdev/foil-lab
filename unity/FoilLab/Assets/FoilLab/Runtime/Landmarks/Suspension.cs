// Suspension.cs — a two-tower suspension bridge (main span, two side spans) from boxes: deck, towers with cross struts, parabolic main cables,
// suspenders. Local frame: z along the span, x across; placed with MeshKit.SetFrame. Visual only (see MAP_DETAIL_PLAN D3). World metres are real x 0.7.
using UnityEngine;

namespace FoilLab
{
    public static class SuspensionMesh
    {
        public struct Spec { public float Main, Side, TowerH, DeckTop, DeckWidth, TowerSpacing, CableMid, LegSize; }
        /// <summary>Golden Gate: main span 1280 m, side spans 343 m, towers 227 m, deck 67 m above the water, deck 27 m wide (all x 0.7).</summary>
        public static readonly Spec GoldenGate = new Spec { Main = 896f, Side = 240f, TowerH = 159f, DeckTop = 47f, DeckWidth = 19f, TowerSpacing = 19f, CableMid = 50f, LegSize = 4.5f };
        static readonly Color Orange = new Color(0.50f, 0.036f, 0.022f, 1), DeckCol = new Color(0.12f, 0.11f, 0.11f, 1);

        public static Mesh Build(TerrainQueries q, Vector2 centre, Vector2 axis, Spec s)
        {
            var k = new MeshKit(); k.SetFrame(centre, Mathf.Atan2(-axis.x, axis.y));
            float tz = s.Main * 0.5f, end = tz + s.Side, cx = s.TowerSpacing * 0.5f;
            k.Box(new Vector3(0, s.DeckTop - 1.5f, 0), Vector3.right, Vector3.up, Vector3.forward, new Vector3(s.DeckWidth * 0.5f, 1.5f, end), DeckCol);
            foreach (int ts in new[] { -1, 1 })   // towers: two legs from the seabed, struts, a deck-level portal
            {
                float z = ts * tz; var w = k.ToWeb(0, z);
                float bot = Mathf.Min(-12f, (float)q.HeightAt(w.x, w.y) - 1f);
                foreach (int side in new[] { -1, 1 })
                    k.Box(new Vector3(side * cx, (bot + s.TowerH) * 0.5f, z), Vector3.right, Vector3.up, Vector3.forward, new Vector3(s.LegSize * 0.5f, (s.TowerH - bot) * 0.5f, s.LegSize * 0.75f), Orange);
                for (int i = 0; i < 9; i++)
                {
                    float y = s.DeckTop + (s.TowerH - s.DeckTop) * (i + 1) / 9.5f;
                    k.Box(new Vector3(0, y, z), Vector3.right, Vector3.up, Vector3.forward, new Vector3(cx, 1.4f, 1.6f), Orange);
                }
                k.Box(new Vector3(0, s.DeckTop - 3.5f, z), Vector3.right, Vector3.up, Vector3.forward, new Vector3(cx, 1.2f, 2.2f), Orange);
            }
            float sag = s.TowerH - s.CableMid;
            float CableY(float z)   // main span parabola, side spans straight to the anchorage at deck + 12 m
            {
                float a = Mathf.Abs(z);
                if (a <= tz) return s.TowerH - sag * (1 - (z / tz) * (z / tz));
                return Mathf.Lerp(s.TowerH, s.DeckTop + 12f, (a - tz) / s.Side);
            }
            foreach (int side in new[] { -1, 1 })
            {
                float x = side * cx; const int seg = 28;
                for (float z0 = -end; z0 < end - 0.01f;)
                {
                    float z1 = Mathf.Min(end, z0 + (z0 < -tz || z0 >= tz ? s.Side / 8f : s.Main / seg));
                    k.Beam(new Vector3(x, CableY(z0), z0), new Vector3(x, CableY(z1), z1), 0.45f, Orange);
                    z0 = z1;
                }
                for (float z = -end + 12; z < end - 6; z += 14)   // suspenders to the deck edge
                    if (Mathf.Abs(Mathf.Abs(z) - tz) > 6) k.Beam(new Vector3(x, CableY(z), z), new Vector3(side * s.DeckWidth * 0.5f, s.DeckTop, z), 0.09f, Orange);
            }
            return k.ToMesh("suspension bridge");
        }
    }
}
