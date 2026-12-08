// TerrainQueries.cs — terrain.js's CPU queries for CdA: heightAt, isWater, distanceToShore, beachAt (world metres, web
// frame, terrain shift 0). Plain C#. The DEM levels are decoded as terrain.js decodeLevel does (16-bit height in R·256+G
// as decimetres + 200 m, water flag in B, chamfer distances to land / water), with the same float32 storage, so the
// samples match the web's to float rounding (Tests/EditMode/TerrainQueryParityTests, Golden/TerrainQueries.txt).
// Rgba arrays are the DEM PNGs' bytes in the web's row order (EnvironmentView.DecodeShorePng decodes any PNG so).
using System;

namespace FoilLab
{
    public sealed class TerrainQueries
    {
        public const double S = 0.7;   // world.js WORLD_SCALE

        public sealed class Level
        {
            public string Name; public double Half, Px, WaterY; public int W, H;
            public float[] Hgt, E, D, L; public byte[] Water;
        }

        public readonly Level[] Levels;   // finest first (near, mid, far)
        readonly ShoreField _shore;
        readonly float[] _beach;          // shore field G / 255 (terrain.js sfBeach)

        /// <summary>terrain.js LEVELS: geo half sizes 1600 / 8000 / 40000 m; drawn water plane -2.1 / -2.1 / -5.6 m.</summary>
        public TerrainQueries(byte[] nearRgba, int nearW, byte[] midRgba, int midW, byte[] farRgba, int farW, ShoreField shore)
        {
            Levels = new[] {
                Decode(nearRgba, nearW, "near", 1600, -2.1),
                Decode(midRgba, midW, "mid", 8000, -2.1),
                Decode(farRgba, farW, "far", 40000, -5.6),
            };
            _shore = shore;
            if (shore != null)
            {
                _beach = new float[ShoreField.Res * ShoreField.Res];
                for (int i = 0; i < _beach.Length; i++) _beach[i] = (float)(shore.Rgba[i * 4 + 1] / 255.0);
            }
        }

        static Level Decode(byte[] src, int w, string name, double geoHalf, double waterY)
        {
            if (src == null || w <= 0 || src.Length % (w * 4) != 0) throw new ArgumentException("DEM " + name + ": need RGBA rows");
            int h = src.Length / (w * 4), n = w * h;
            var g = new Level { Name = name, W = w, H = h, WaterY = waterY, Hgt = new float[n], E = new float[n], Water = new byte[n] };
            var land = new byte[n];
            for (int i = 0; i < n; i++)
            {
                double v = src[i * 4] * 256 + src[i * 4 + 1], hh = (v / 10 - 200) * S;
                bool water = src[i * 4 + 2] > 127;
                g.Water[i] = (byte)(water ? 1 : 0); land[i] = (byte)(water ? 0 : 1);
                g.Hgt[i] = (float)(water ? Math.Min(hh, 0) : Math.Max(hh, 0));
                g.E[i] = (float)(water ? waterY : Math.Max(hh, 0.25));
            }
            g.Half = geoHalf * S; g.Px = 2 * g.Half / w;
            g.D = Chamfer(g.Water, w, h); g.L = Chamfer(land, w, h);
            for (int i = 0; i < n; i++) { g.D[i] = (float)Math.Min(g.D[i] * g.Px, 1e6); g.L[i] = (float)Math.Min(g.L[i] * g.Px, 1e6); }
            return g;
        }

        /// <summary>terrain.js chamfer: two-pass 3×3 chamfer distance (pixels) to the nearest seed, float32 storage.</summary>
        public static float[] Chamfer(byte[] seed, int w, int h)
        {
            int n = w * h; var D = new float[n]; const double INF = 1e9, R2 = 1.4142135623730951;
            for (int i = 0; i < n; i++) D[i] = seed[i] != 0 ? 0f : (float)INF;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                {
                    int i = y * w + x; double d = D[i];
                    if (x > 0) d = Math.Min(d, D[i - 1] + 1.0);
                    if (y > 0) { d = Math.Min(d, D[i - w] + 1.0); if (x > 0) d = Math.Min(d, D[i - w - 1] + R2); if (x < w - 1) d = Math.Min(d, D[i - w + 1] + R2); }
                    D[i] = (float)d;
                }
            for (int y = h - 1; y >= 0; y--)
                for (int x = w - 1; x >= 0; x--)
                {
                    int i = y * w + x; double d = D[i];
                    if (x < w - 1) d = Math.Min(d, D[i + 1] + 1.0);
                    if (y < h - 1) { d = Math.Min(d, D[i + w] + 1.0); if (x < w - 1) d = Math.Min(d, D[i + w + 1] + R2); if (x > 0) d = Math.Min(d, D[i + w - 1] + R2); }
                    D[i] = (float)d;
                }
            return D;
        }

        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;

        Level LevelAt(double x, double z)
        {
            foreach (var g in Levels) if (Math.Abs(x) <= g.Half && Math.Abs(z) <= g.Half) return g;
            return null;
        }
        Level Lvl(double x, double z) => LevelAt(x, z) ?? Levels[Levels.Length - 1];

        static double Bilin(Level g, float[] a, double x, double z)
        {
            double fx = Clamp((x + g.Half) / g.Px - 0.5, 0, g.W - 1.0001), fz = Clamp((z + g.Half) / g.Px - 0.5, 0, g.H - 1.0001);
            int ix = (int)fx, iz = (int)fz; double tx = fx - ix, tz = fz - iz; int i = iz * g.W + ix;
            return (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - tz) + (a[i + g.W] * (1 - tx) + a[i + g.W + 1] * tx) * tz;
        }

        /// <summary>Ground height (world m): DEM height, water cells clamped to ≤ 0, land to ≥ 0.</summary>
        public double HeightAt(double x, double z) { var g = Lvl(x, z); return Bilin(g, g.Hgt, x, z); }

        /// <summary>The DEM's water flag at the containing cell; false beyond the far level.</summary>
        public bool IsWater(double x, double z)
        {
            var g = LevelAt(x, z); if (g == null) return false;
            int ix = (int)Clamp(Math.Floor((x + g.Half) / g.Px), 0, g.W - 1), iz = (int)Clamp(Math.Floor((z + g.Half) / g.Px), 0, g.H - 1);
            return g.Water[iz * g.W + ix] == 1;
        }

        /// <summary>Signed distance to shore (world m, positive offshore): the baked shore field inside it, else the DEM's
        /// chamfer distances; 1e4 beyond the far level.</summary>
        public double DistanceToShore(double x, double z)
        {
            if (_shore != null)
            {
                double texel = ShoreField.Size / ShoreField.Res;
                double fx = (x - ShoreField.CentreX) / texel + ShoreField.Res / 2 - 0.5, fz = (z - ShoreField.CentreZ) / texel + ShoreField.Res / 2 - 0.5;
                if (fx >= 0 && fz >= 0 && fx < ShoreField.Res - 1 && fz < ShoreField.Res - 1)
                    return Field(_shore.Sdf, fx, fz);
            }
            if (LevelAt(x, z) == null) return 1e4;
            var g = Lvl(x, z);
            return IsWater(x, z) ? Bilin(g, g.L, x, z) : -Bilin(g, g.D, x, z);
        }

        /// <summary>Beach mask 0..1 (shore field G, bilinear); 0 outside the field.</summary>
        public double BeachAt(double x, double z)
        {
            if (_beach == null) return 0;
            double texel = ShoreField.Size / ShoreField.Res;
            double fx = (x - ShoreField.CentreX) / texel + ShoreField.Res / 2 - 0.5, fz = (z - ShoreField.CentreZ) / texel + ShoreField.Res / 2 - 0.5;
            if (!(fx >= 0 && fz >= 0 && fx < ShoreField.Res - 1 && fz < ShoreField.Res - 1)) return 0;
            return Field(_beach, fx, fz);
        }

        static double Field(float[] A, double fx, double fz)
        {
            int ix = (int)fx, iz = (int)fz, R = ShoreField.Res; double tx = fx - ix, tz = fz - iz; int i = iz * R + ix;
            return (A[i] * (1 - tx) + A[i + 1] * tx) * (1 - tz) + (A[i + R] * (1 - tx) + A[i + R + 1] * tx) * tz;
        }
    }
}
