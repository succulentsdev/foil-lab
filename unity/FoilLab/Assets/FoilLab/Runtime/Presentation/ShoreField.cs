// ShoreField.cs — terrain.js's shore field for CdA (SHORE_FIELD: 4096 m square round (700, -100), 1024² texels),
// loaded from the bake (assets/baked/shore-field.png + shore-sdf.bin, as terrain.js applyBakedShore), and env.js's
// coarse far field derived from it (shoreFarField) for the teal -> navy fall-off beyond R's 255 m. Plain C#, web frame.
//
// RGBA8 per texel, row j along +z (texel (i, j) centred at x = cx - size/2 + (i + .5) size/res, likewise z):
//   R metres offshore (water; 0 on land), G beach mask, B metres inland (land), A beach-ness of the nearest shore.
// Rgba must be the PNG's own bytes in that row order. Note: the web build decodes the PNG through a 2D canvas,
// which premultiplies alpha: in Chrome every texel with A = 0 (93 % of this file) comes back with R = G = B = 0, so the
// live water reads "0 m from shore" almost everywhere. The port uses the file's real bytes (README: known divergence).
using System;

namespace FoilLab
{
    public sealed class ShoreField
    {
        public const double CentreX = 700, CentreZ = -100, Size = 4096;   // terrain.js SHORE_FIELD (CdA), world m
        public const int Res = 1024;
        public const double MaxDistance = 255;                           // R saturates here (metres)

        public readonly byte[] Rgba;     // Res² × 4, row j along +z
        public readonly float[] Sdf;     // signed distance to shore, world m (int16 / 16), positive offshore
        public readonly byte[] Far;      // env.js shoreFarField: FarRes², metres / FarScale
        public readonly int FarRes;
        public const double FarScale = 8;

        public ShoreField(byte[] rgbaWebRows, short[] sdf)
        {
            if (rgbaWebRows == null || rgbaWebRows.Length != Res * Res * 4) throw new ArgumentException("shore field must be 1024² RGBA");
            if (sdf == null || sdf.Length != Res * Res) throw new ArgumentException("shore SDF must be 1024² int16");
            Rgba = rgbaWebRows;
            Sdf = new float[sdf.Length];
            for (int i = 0; i < sdf.Length; i++) Sdf[i] = sdf[i] / 16.0f;
            Far = FarField(Rgba, Res, 4, Size, out FarRes);
        }

        /// <summary>The .bin bake: little-endian int16 per texel.</summary>
        public static short[] ReadSdf(byte[] bin)
        {
            var s = new short[bin.Length / 2];
            for (int i = 0; i < s.Length; i++) s[i] = (short)(bin[i * 2] | (bin[i * 2 + 1] << 8));
            return s;
        }

        /// <summary>env.js shoreFarField(src, n, stride, size, block = 4, scale = 8): per 4×4 block the nearest R (a seed
        /// where any texel is under 254.5 m), then a two-pass 5×5 chamfer distance in metres, stored as metres / 8.</summary>
        public static byte[] FarField(byte[] src, int n, int stride, double size, out int m, int block = 4, double scale = FarScale)
        {
            stride = Math.Max(1, stride);
            m = n / block;
            if (m < 2 || src == null || src.Length < n * n * stride) { m = 0; return null; }
            float cell = (float)(size / n * block);
            const float INF = 1e9f;
            var D = new float[m * m];
            int seeds = 0;
            for (int J = 0; J < m; J++)
                for (int I = 0; I < m; I++)
                {
                    int mn = 255;
                    for (int j = 0; j < block; j++)
                    {
                        int row = (J * block + j) * n + I * block;
                        for (int i = 0; i < block; i++) { int v = src[(row + i) * stride]; if (v < mn) mn = v; }
                    }
                    if (mn < 254.5) { D[J * m + I] = mn; seeds++; } else D[J * m + I] = INF;
                }
            if (seeds == 0) { m = 0; return null; }
            // weights as JS doubles; D is a Float32Array, so each relaxed sum is stored as float
            double a = cell, b = cell * Math.Sqrt(2), c = cell * Math.Sqrt(5);
            int[] KI = { -1, 0, -1, 1, -2, 2, -1, 1 }, KJ = { 0, -1, -1, -1, -1, -1, -2, -2 };
            double[] KW = { a, a, b, b, c, c, c, c };
            for (int s = 1; s >= -1; s -= 2)
                for (int jj = 0; jj < m; jj++)
                {
                    int J = s > 0 ? jj : m - 1 - jj;
                    for (int ii = 0; ii < m; ii++)
                    {
                        int I = s > 0 ? ii : m - 1 - ii;
                        double d = D[J * m + I];
                        for (int k = 0; k < 8; k++)
                        {
                            int x = I + s * KI[k], y = J + s * KJ[k];
                            if (x < 0 || y < 0 || x >= m || y >= m) continue;
                            double v = D[y * m + x] + KW[k];
                            if (v < d) d = v;
                        }
                        D[J * m + I] = (float)d;
                    }
                }
            var data = new byte[m * m];
            for (int k = 0; k < m * m; k++) data[k] = (byte)Math.Min(255, Math.Floor(D[k] / scale + 0.5));   // Math.round
            return data;
        }
    }
}
