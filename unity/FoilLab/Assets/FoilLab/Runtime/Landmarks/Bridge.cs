// Bridge.cs — a steel through-truss bridge across a river on concrete piers, along any heading. Authored in a local frame
// (x across, z along the span, z from t0 to t1) and placed with MeshKit.SetFrame. World metres are real size x 0.7.
// Visual only: the sim reads no Unity colliders, so nothing here stops a boat (see MAP_DETAIL_PLAN D3).
using System.Collections.Generic;
using UnityEngine;

namespace FoilLab
{
    public static class BridgeMesh
    {
        public struct Spec { public float DeckTop, TrussH, Width, MaxSpan; }
        /// <summary>Bridge of the Gods: about 42 m clearance (x 0.7), cantilever truss, spans to 140 m.</summary>
        public static readonly Spec BridgeOfTheGods = new Spec { DeckTop = 29.5f, TrussH = 9f, Width = 5.1f, MaxSpan = 140f };
        /// <summary>Bay Bridge west crossing, simplified to a through-truss viaduct: deck 22 m up (x 0.7), 17 m wide, spans to 110 m.</summary>
        public static readonly Spec BayBridge = new Spec { DeckTop = 22f, TrussH = 6f, Width = 17f, MaxSpan = 110f };
        public static readonly Spec Small = new Spec { DeckTop = 14.5f, TrussH = 5.5f, Width = 5f, MaxSpan = 68f };

        public const float DeckThick = 0.8f, Panel = 8f, LaneClear = 50f, Overrun = 120f;
        static readonly Color Steel = new Color(0.22f, 0.25f, 0.27f, 1), Concrete = new Color(0.36f, 0.35f, 0.33f, 1), Deck = new Color(0.10f, 0.10f, 0.11f, 1);

        /// <summary>From a water point, along +-axis to the first land each way, Overrun m further. (t0 negative, t1 positive). Null if the centre is land or a bank is beyond 3 km.</summary>
        public static (float t0, float t1)? Banks(TerrainQueries q, Vector2 centre, Vector2 axis)
        {
            if (!q.IsWater(centre.x, centre.y)) return null;
            float t0 = 0, t1 = 0;
            while (q.IsWater(centre.x + axis.x * t1, centre.y + axis.y * t1) && t1 < 3000) t1 += 5;
            while (q.IsWater(centre.x + axis.x * t0, centre.y + axis.y * t0) && t0 > -3000) t0 -= 5;
            if (t1 >= 3000 || t0 <= -3000) return null;
            return (t0 - Overrun, t1 + Overrun);
        }

        /// <summary>Pier positions along the span: even, at most maxSpan apart. With laneT (where the spawn lane crosses the span) one centre span of
        /// 2 x LaneClear, wider than maxSpan, leaves the lane free of piers.</summary>
        public static List<float> PierTs(float t0, float t1, float maxSpan, float? laneT)
        {
            var ts = new List<float>();
            void Run(float a, float b) { int n = Mathf.Max(1, Mathf.CeilToInt((b - a) / maxSpan)); for (int i = 0; i <= n; i++) ts.Add(a + (b - a) * i / n); }
            if (laneT.HasValue && t0 < laneT.Value - LaneClear && t1 > laneT.Value + LaneClear) { Run(t0, laneT.Value - LaneClear); Run(laneT.Value + LaneClear, t1); } else Run(t0, t1);
            return ts;
        }

        public static Mesh Build(TerrainQueries q, Vector2 centre, Vector2 axis, float t0, float t1, Spec s, float? laneT = null)
        {
            var k = new MeshKit(); k.SetFrame(centre, Mathf.Atan2(-axis.x, axis.y));   // local +z along the axis
            float hw = s.Width * 0.5f, deckBot = s.DeckTop - DeckThick, topY = s.DeckTop + s.TrussH;
            k.Box(new Vector3(0, s.DeckTop - DeckThick * 0.5f, (t0 + t1) * 0.5f), Vector3.right, Vector3.up, Vector3.forward, new Vector3(hw, DeckThick * 0.5f, (t1 - t0) * 0.5f), Deck);
            foreach (var t in PierTs(t0, t1, s.MaxSpan, laneT))   // concrete piers down to the ground or the lakebed
            {
                var w = k.ToWeb(0, t);
                float bot = Mathf.Min(-3f, (float)q.HeightAt(w.x, w.y) - 0.5f);
                k.Box(new Vector3(0, (deckBot + bot) * 0.5f, t), Vector3.right, Vector3.up, Vector3.forward, new Vector3(hw * 0.8f, (deckBot - bot) * 0.5f, 1.1f), Concrete);
            }
            int panels = Mathf.Max(1, Mathf.RoundToInt((t1 - t0) / Panel)); float dz = (t1 - t0) / panels;
            for (int side = -1; side <= 1; side += 2)
            {
                float sx = side * hw;
                k.Beam(new Vector3(sx, topY, t0), new Vector3(sx, topY, t1), 0.28f, Steel);                 // top chord
                k.Beam(new Vector3(sx, s.DeckTop, t0), new Vector3(sx, s.DeckTop, t1), 0.28f, Steel);       // bottom chord at deck level
                for (int i = 0; i <= panels; i++)
                {
                    float t = t0 + dz * i;
                    k.Beam(new Vector3(sx, s.DeckTop, t), new Vector3(sx, topY, t), 0.2f, Steel);            // vertical
                    if (i < panels)
                    {
                        bool up = (i & 1) == 0;                                                              // alternating diagonal
                        k.Beam(new Vector3(sx, up ? s.DeckTop : topY, t), new Vector3(sx, up ? topY : s.DeckTop, t + dz), 0.14f, Steel);
                    }
                }
            }
            for (float t = t0; t <= t1; t += Panel * 4)   // portal bracing across the top
                k.Beam(new Vector3(-hw, topY, t), new Vector3(hw, topY, t), 0.16f, Steel);
            return k.ToMesh("bridge");
        }
    }
}
