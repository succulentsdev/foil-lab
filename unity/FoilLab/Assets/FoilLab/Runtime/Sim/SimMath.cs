// SimMath.cs — numeric helpers shared by the simulation (port of the small helpers in physics.js / waves.js).
// Everything is double precision: the JS original runs in doubles, and the parity tests compare against its traces.
using System;

namespace FoilLab.Sim
{
    public static class SimMath
    {
        public const double KT = 0.514444;          // m/s per knot
        public const double LB = 0.45359237;        // kg per lb
        public const double FT2 = 0.09290304;       // m² per sq ft
        public const double G = 9.81;
        public const double RHO_WATER = 1000;       // fresh water (Lake Coeur d'Alene)
        public const double RHO_AIR = 1.225;
        public const double PI = Math.PI;
        public const double D2R = Math.PI / 180;
        public const double R2D = 180 / Math.PI;

        public static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
        public static double Lerp(double a, double b, double t) => a + (b - a) * t;
        public static double WrapPi(double a) => Math.Atan2(Math.Sin(a), Math.Cos(a));

        // JS Math.sign: NaN stays NaN, ±0 stays 0 (System.Math.Sign throws on NaN)
        public static double Sign(double v) => v > 0 ? 1 : v < 0 ? -1 : v;

        // JS `x || d` for numbers: 0 and NaN fall back to d
        public static double OrElse(double v, double d) => (v == 0 || double.IsNaN(v)) ? d : v;

        // V8's Math.hypot: scale by the largest magnitude, Kahan-compensated sum (bit-closer to the JS traces than a plain sqrt)
        public static double Hypot(double a, double b)
        {
            a = Math.Abs(a); b = Math.Abs(b);
            if (double.IsInfinity(a) || double.IsInfinity(b)) return double.PositiveInfinity;
            if (double.IsNaN(a) || double.IsNaN(b)) return double.NaN;
            double max = a > b ? a : b;
            if (max == 0) return 0;
            double sum = 0, comp = 0;
            Kahan(a / max, ref sum, ref comp);
            Kahan(b / max, ref sum, ref comp);
            return Math.Sqrt(sum) * max;
        }

        public static double Hypot(double a, double b, double c)
        {
            a = Math.Abs(a); b = Math.Abs(b); c = Math.Abs(c);
            if (double.IsInfinity(a) || double.IsInfinity(b) || double.IsInfinity(c)) return double.PositiveInfinity;
            if (double.IsNaN(a) || double.IsNaN(b) || double.IsNaN(c)) return double.NaN;
            double max = a > b ? a : b; if (c > max) max = c;
            if (max == 0) return 0;
            double sum = 0, comp = 0;
            Kahan(a / max, ref sum, ref comp);
            Kahan(b / max, ref sum, ref comp);
            Kahan(c / max, ref sum, ref comp);
            return Math.Sqrt(sum) * max;
        }

        static void Kahan(double n, ref double sum, ref double comp)
        {
            double summand = n * n - comp;
            double prelim = sum + summand;
            comp = (prelim - sum) - summand;
            sum = prelim;
        }
    }

    /// <summary>Double-precision 3-vector (boat or level frame). Mirrors physics.js's [x, y, z] array helpers without allocating.</summary>
    public readonly struct V3
    {
        public readonly double x, y, z;
        public V3(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        public static readonly V3 Zero = new V3(0, 0, 0);

        public static V3 operator +(V3 a, V3 b) => new V3(a.x + b.x, a.y + b.y, a.z + b.z);
        public static V3 operator -(V3 a, V3 b) => new V3(a.x - b.x, a.y - b.y, a.z - b.z);
        public static V3 operator *(V3 a, double s) => new V3(a.x * s, a.y * s, a.z * s);
        public static double Dot(V3 a, V3 b) => a.x * b.x + a.y * b.y + a.z * b.z;
        public static V3 Cross(V3 a, V3 b) => new V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
        public double Length => SimMath.Hypot(x, y, z);
        public V3 Normalized
        {
            get { double l = Length; if (l == 0 || double.IsNaN(l)) l = 1; return new V3(x / l, y / l, z / l); }
        }
        public double this[int i] => i == 0 ? x : i == 1 ? y : z;

        // rotation R = Rz(th)·Rx(ph) applied to a boat-local vector
        public static V3 Rot(V3 v, double cth, double sth, double cph, double sph)
        {
            double y1 = v.y * cph - v.z * sph, z1 = v.y * sph + v.z * cph;
            return new V3(v.x * cth - y1 * sth, v.x * sth + y1 * cth, z1);
        }
        // inverse rotation (level -> boat)
        public static V3 RotT(V3 v, double cth, double sth, double cph, double sph)
        {
            double x1 = v.x * cth + v.y * sth, y1 = -v.x * sth + v.y * cth;
            return new V3(x1, y1 * cph + v.z * sph, -y1 * sph + v.z * cph);
        }
        public override string ToString() => $"({x}, {y}, {z})";
    }
}
