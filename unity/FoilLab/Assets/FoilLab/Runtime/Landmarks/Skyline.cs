// Skyline.cs — distant silhouettes from boxes: stacked-box towers (San Francisco's skyline, Coit Tower) and Alcatraz's buildings. Placed from real
// lat / lon through GeoFrame, standing on the DEM. Merged into one mesh. World metres are real x 0.7.
using System;
using UnityEngine;

namespace FoilLab
{
    public static class SkylineMesh
    {
        public struct Tower { public double Lat, Lon; public float Height, Foot; public int Taper; public Color Colour; public float Yaw; }   // Taper: 0 prism, n = n setbacks narrowing to a point-ish top

        static readonly Color Glass = new Color(0.10f, 0.14f, 0.19f, 1), Concrete = new Color(0.30f, 0.29f, 0.27f, 1), White = new Color(0.55f, 0.55f, 0.52f, 1), Brick = new Color(0.25f, 0.12f, 0.08f, 1);

        public static readonly Tower[] SanFrancisco =
        {
            new Tower { Lat = 37.7952, Lon = -122.4028, Height = 260, Foot = 53, Taper = 6, Colour = White },    // Transamerica Pyramid
            new Tower { Lat = 37.7897, Lon = -122.3969, Height = 326, Foot = 48, Taper = 4, Colour = Glass },    // Salesforce Tower
            new Tower { Lat = 37.7925, Lon = -122.4040, Height = 237, Foot = 50, Taper = 1, Colour = Concrete }, // 555 California
            new Tower { Lat = 37.7931, Lon = -122.3972, Height = 183, Foot = 45, Taper = 0, Colour = Glass },    // 101 California
            new Tower { Lat = 37.7921, Lon = -122.3993, Height = 172, Foot = 42, Taper = 0, Colour = Glass },
            new Tower { Lat = 37.7911, Lon = -122.3957, Height = 160, Foot = 40, Taper = 1, Colour = Concrete },
            new Tower { Lat = 37.7940, Lon = -122.4010, Height = 148, Foot = 38, Taper = 0, Colour = Concrete },
            new Tower { Lat = 37.7905, Lon = -122.4010, Height = 140, Foot = 44, Taper = 0, Colour = Glass },
            new Tower { Lat = 37.7899, Lon = -122.3990, Height = 125, Foot = 36, Taper = 0, Colour = Concrete },
            new Tower { Lat = 37.7887, Lon = -122.4018, Height = 118, Foot = 40, Taper = 0, Colour = Glass },
            new Tower { Lat = 37.7878, Lon = -122.3975, Height = 150, Foot = 36, Taper = 1, Colour = Glass },
            new Tower { Lat = 37.7955, Lon = -122.3958, Height = 105, Foot = 40, Taper = 0, Colour = Concrete },
            new Tower { Lat = 37.7964, Lon = -122.4048, Height = 95, Foot = 38, Taper = 0, Colour = Brick },
            new Tower { Lat = 37.7872, Lon = -122.4052, Height = 110, Foot = 38, Taper = 0, Colour = Concrete },
            new Tower { Lat = 37.8024, Lon = -122.4058, Height = 64, Foot = 11, Taper = 0, Colour = White },    // Coit Tower
        };

        public static Mesh Build(TerrainQueries q, GeoFrame g, Tower[] towers) { var k = new MeshKit(); Add(k, q, g, towers); return k.ToMesh("skyline"); }

        public static void Add(MeshKit k, TerrainQueries q, GeoFrame g, Tower[] towers)
        {
            foreach (var t in towers)
            {
                var p = g.ToWeb(t.Lat, t.Lon); float ground = (float)q.HeightAt(p.x, p.y) - 2f;
                float h = t.Height * 0.7f, f = t.Foot * 0.7f, yaw = t.Yaw;
                int steps = Math.Max(1, t.Taper + 1); float y = ground;
                for (int i = 0; i < steps; i++)
                {
                    bool spire = t.Taper > 0 && i == steps - 1;   // the last setback of a tapered tower is a short spire
                    float sh = t.Taper == 0 ? h : spire ? h * 0.12f : h * 0.88f / (steps - 1);
                    float w = t.Taper > 0 ? f * (1f - 0.8f * i / steps) : f;
                    if (t.Taper > 0 && i == steps - 1) w = f * 0.06f;
                    k.BoxYaw(new Vector3(p.x, y + sh * 0.5f, p.y), yaw, new Vector3(w * 0.5f, sh * 0.5f, w * 0.5f), t.Colour);
                    y += sh;
                }
            }
        }
    }

    public static class AlcatrazMesh
    {
        static readonly Color Wall = new Color(0.30f, 0.28f, 0.25f, 1), Roof = new Color(0.12f, 0.11f, 0.10f, 1), Steel = new Color(0.18f, 0.18f, 0.19f, 1), Lamp = new Color(0.55f, 0.54f, 0.50f, 1);
        /// <summary>Cellhouse (150 x 30 x 15 m, long axis NW-SE), water tower (steel tank on legs, 25 m) and lighthouse (25 m) on the island crest.</summary>
        public static Mesh Build(TerrainQueries q, GeoFrame g)
        {
            var k = new MeshKit(); var c = g.ToWeb(37.8267, -122.4230);
            float gy = (float)q.HeightAt(c.x, c.y); float yaw = Mathf.Atan2(g.Dir(300).y, g.Dir(300).x);
            k.BoxYaw(new Vector3(c.x, gy + 5.2f, c.y), yaw, new Vector3(52f, 5.2f, 10.5f), Wall);                 // cellhouse
            k.BoxYaw(new Vector3(c.x, gy + 10.8f, c.y), yaw, new Vector3(52f, 0.6f, 11.2f), Roof);
            var wt = c + g.Dir(30) * 70f;                                                                       // water tower, north-east of it
            float wy = (float)q.HeightAt(wt.x, wt.y);
            for (int i = 0; i < 4; i++) k.BoxYaw(new Vector3(wt.x + (i % 2 - .5f) * 6f, wy + 7f, wt.y + (i / 2 - .5f) * 6f), 0, new Vector3(0.5f, 7f, 0.5f), Steel);
            k.BoxYaw(new Vector3(wt.x, wy + 17f, wt.y), 0, new Vector3(5f, 3.5f, 5f), Steel);
            var lh = c + g.Dir(215) * 60f;                                                                      // lighthouse, south-west
            float ly = (float)q.HeightAt(lh.x, lh.y);
            k.BoxYaw(new Vector3(lh.x, ly + 8.5f, lh.y), 0, new Vector3(2.2f, 8.5f, 2.2f), Lamp);
            k.BoxYaw(new Vector3(lh.x, ly + 18f, lh.y), 0, new Vector3(1.4f, 1.2f, 1.4f), Roof);
            return k.ToMesh("alcatraz");
        }
    }
}
