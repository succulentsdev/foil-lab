// FantasyWinds.cs — the ten fantasy maps' windField(x, z, t) (src/maps/fantasy/<id>.js) in C# (phase 7d-2d), line for line, in double like the web. Positions are tile
// coordinates (wrapped to -tile/2 .. tile/2 by the caller), t the map's clock. The data each field closes over (peaks, vents, trees ...) is Data/Baked/fantasy/fantasy-<id>-wind.json
// (unity/tools/extract_fantasy_wind.mjs). Checked against Golden/FantasyWind-<id>.txt by TerrainParityTests.FantasyWindMatchesWeb.
using System;
using UnityEngine;

namespace FoilLab
{
    public static class FantasyWinds
    {
        [Serializable] public sealed class Pt { public double x, z, R, r, h, pad, spin, ph; }
        [Serializable] public sealed class Data
        {
            public Pt[] SITES, PEAKS, VENTS, AMPHI, BERGS, SLUSH, TREES, SHAFT_GROUPS, GATES, HEROES, LOTUS;
            public float[] POOLS; public double ZW;
        }

        const double TAU = Math.PI * 2;
        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
        static double Smooth(double a, double b, double x) { double t = Clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
        static double WrapD(double d, double T) => d - T * Math.Floor(d / T + 0.5);   // JS Math.round: half up
        static double Dist(double ax, double az, double bx, double bz, double T) { double dx = WrapD(ax - bx, T), dz = WrapD(az - bz, T); return Math.Sqrt(dx * dx + dz * dz); }

        // core.js tileNoise / h2 (32-bit integer hash, as Math.imul)
        static double H2(int x, int z)
        {
            int n = unchecked(x * 374761393 + z * 668265263);
            n = unchecked((n ^ (int)((uint)n >> 13)) * 1274126177);
            return (uint)(n ^ (int)((uint)n >> 16)) / 4294967296.0;
        }
        static double TileNoise(double x, double z, double T, double scale)
        {
            double u = ((x / T) % 1 + 1) % 1, v = ((z / T) % 1 + 1) % 1; int n = (int)Math.Max(1, Math.Floor(T * scale + 0.5));
            double fx = u * n, fz = v * n; int ix = (int)Math.Floor(fx), iz = (int)Math.Floor(fz); double tx = fx - ix, tz = fz - iz;
            double G(int i, int j) => H2(((i % n) + n) % n, ((j % n) + n) % n);
            double ux = tx * tx * (3 - 2 * tx), uz = tz * tz * (3 - 2 * tz);
            double L(double a, double b, double t) => a + (b - a) * t;
            return L(L(G(ix, iz), G(ix + 1, iz), ux), L(G(ix, iz + 1), G(ix + 1, iz + 1), ux), uz);
        }

        static FantasyWind W(double speed, double direction, double turbulence, double updraft, double drag) =>
            new FantasyWind { Speed = (float)speed, Direction = (float)direction, Turbulence = (float)turbulence, Updraft = (float)updraft, Drag = (float)drag };
        // the same value in double, for the parity test
        public delegate (double speed, double direction, double turbulence, double updraft, double drag) Field(double x, double z, double t);

        public static Field Create(string id, string dataJson, double T)
        {
            var D = string.IsNullOrEmpty(dataJson) ? new Data() : JsonUtility.FromJson<Data>(dataJson);
            double K1 = TAU / T;
            switch (id)
            {
                case "bioluminescent-trench":
                {
                    const double W0 = 130, LANE_S = 160, LANE_W = 0.07;
                    double Zc(double x) => 240 * Math.Sin(K1 * x) + 80 * Math.Sin(2 * K1 * x + 1);
                    double LaneAt(double x, double z) { double u = z / LANE_S + 0.12 * Math.Sin(x * TAU / (LANE_S * 15)); return 1 - Math.Min(1, Math.Max(0, Math.Abs(u - Math.Floor(u) - 0.5) / LANE_W)); }
                    return (x, z, t) =>
                    {
                        double o = Math.Abs(WrapD(z - Zc(x), T));
                        double dir = -Math.PI / 2 + 0.28 * Math.Sin(K1 * x * 2 + 0.03 * t) + 0.12 * Math.Sin(t * TAU / 70);
                        double lee = Math.Max(0, Math.Min(1, (o - W0 - 40) / 80));
                        double speed = 1.08 - 0.22 * lee + 0.08 * Math.Sin(K1 * 3 * x - 0.05 * t) + 0.3 * LaneAt(x, z) * (1 - lee);
                        return (speed, dir + lee * 0.25 * Math.Sin(t * 0.3 + x * 0.01), 0.04 + 0.12 * lee, 0, 0);
                    };
                }
                case "sunken-megacity":
                {
                    const double B = 180, AV = 30;
                    return (x, z, t) =>
                    {
                        double d = 0; foreach (var s in D.SITES) d = Math.Max(d, 1 - Dist(x, z, s.x, s.z, T) / s.R);
                        double dir = -Math.PI / 2 + 0.35 * Math.Sin(K1 * x + 0.02 * t) + 0.18 * Math.Sin(2 * K1 * z - 0.03 * t) + 0.12 * Math.Sin(t * TAU / 80);
                        double ax = 1 - Math.Min(1, Math.Abs(WrapD(x, B)) / AV), az = 1 - Math.Min(1, Math.Abs(WrapD(z, B)) / AV);
                        double canyon = Math.Max(ax, az), lee = (1 - canyon) * (0.35 + 0.65 * d);
                        double gust = canyon * (0.12 + 0.1 * d) * (0.6 + 0.4 * Math.Sin(0.5 * t + K1 * 7 * (x + z)));
                        double speed = (1.1 - 0.25 * d + 0.08 * Math.Sin(K1 * 2 * (x - z) + 0.05 * t)) * (1 - 0.3 * lee) + gust;
                        return (speed, dir + d * 0.3 * Math.Sin(t * 0.4 + x * K1 * 9), 0.03 + 0.15 * d + 0.05 * lee, 0, 0);
                    };
                }
                case "cloud-sea":
                    return (x, z, t) =>
                    {
                        double up = 0, lee = 0;
                        foreach (var p in D.PEAKS)
                        {
                            double dx = WrapD(x - p.x, T), dz = WrapD(z - p.z, T), d2 = dx * dx + dz * dz, R = p.r + 60;
                            if (d2 > R * R * 4) continue;
                            up += 0.8 * Math.Exp(-d2 / (R * R)); lee += Math.Exp(-d2 / (R * R * 1.5)) * Math.Max(0, -dz / Math.Sqrt(d2 + 1));
                        }
                        double dir = -Math.PI / 2 + 0.3 * Math.Sin(K1 * x - 0.02 * t) + 0.15 * Math.Sin(2 * K1 * z + 0.03 * t) + 0.1 * Math.Sin(t * TAU / 60);
                        double l = Math.Min(1, lee);
                        return (1.2 + 0.1 * Math.Sin(K1 * 2 * (x + z) + 0.04 * t) - 0.35 * l, dir + 0.4 * l * Math.Sin(t * 0.5), 0.03 + 0.2 * l, Math.Min(1.2, up), 0);
                    };
                case "volcanic-caldera":
                    return (x, z, t) =>
                    {
                        double up = 0;
                        foreach (var v in D.VENTS) { double dx = WrapD(x - v.x, T), dz = WrapD(z - v.z, T), d2 = dx * dx + dz * dz; if (d2 < 6400) up += 1.0 * Math.Exp(-d2 / 900); }
                        double shelter = 0;
                        foreach (var a in D.AMPHI) shelter = Math.Max(shelter, 1 - Math.Max(0, Dist(x, z, a.x, a.z, T) - a.R * 0.6) / 120);
                        double dir = -Math.PI / 2 + 0.45 * Math.Sin(K1 * x + 0.025 * t) + 0.25 * Math.Sin(K1 * 2 * z - 0.02 * t) + 0.15 * Math.Sin(t * TAU / 55);
                        return (1.0 + 0.12 * Math.Sin(K1 * 3 * (x - z) + 0.05 * t) - 0.3 * shelter, dir + 0.5 * shelter * Math.Sin(t * 0.35), 0.06 + 0.2 * shelter, Math.Min(1.5, up), 0);
                    };
                case "antarctic-labyrinth":
                    return (x, z, t) =>
                    {
                        double near = double.PositiveInfinity;
                        foreach (var b in D.BERGS) { double d = Dist(x, z, b.x, b.z, T) - b.R; if (d < near) near = d; }
                        double lee = Math.Max(0, 1 - Math.Max(0, near) / 70);
                        double dir = -Math.PI / 2 + 0.4 * Math.Sin(K1 * x + 0.015 * t) + 0.2 * Math.Sin(K1 * 2 * z - 0.02 * t) + 0.1 * Math.Sin(t * TAU / 70);
                        double front = -WrapD(z - D.ZW, T), kat = front > 0 && front < 700 ? Math.Exp(-front / 260) : 0;
                        double pulse = Math.Pow(Math.Max(0, Math.Sin(0.19 * t + K1 * 5 * x)), 2);
                        double dk = dir + 0.35 * lee * Math.Sin(t * 0.4 + x * K1 * 7);
                        double slush = 0;
                        foreach (var o in D.SLUSH) { double d = Dist(x, z, o.x, o.z, T); if (d < o.R * 1.2) slush = Math.Max(slush, 1 - Math.Max(0, d - o.R * 0.6) / (o.R * 0.6)); }
                        return (1.05 - 0.3 * lee + 0.06 * Math.Sin(K1 * 3 * (x + z) + 0.03 * t) + kat * (0.25 + 0.55 * pulse), dk + (-Math.PI / 2 - dk) * kat * 0.7,
                            0.02 + 0.12 * lee + 0.18 * kat * pulse, 0, 0.55 * slush);
                    };
                case "flooded-canopy":
                    return (x, z, t) =>
                    {
                        double vx = 0, vz = -1, turb = 0.12, up = 0;
                        double speed = 0.55 + 0.35 * (TileNoise(x + 9 * t, z - 6 * t, T, 1.0 / 200) - 0.5);
                        foreach (var tr in D.TREES)
                        {
                            double dx = WrapD(x - tr.x, T), dz = WrapD(z - tr.z, T), d2 = dx * dx + dz * dz;
                            if (d2 > 280 * 280) continue;
                            double d = Math.Sqrt(d2); if (d == 0) d = 1;
                            double f = Math.Exp(-Math.Max(0, d - tr.R) / 75);
                            vx += (-dz / d) * tr.spin * 0.85 * f; vz += (dx / d) * tr.spin * 0.85 * f;
                            if (d < 70) turb += 0.25 * (1 - d / 70);
                            double shelter = Math.Exp(-Math.Pow(dx / (tr.R * 3.2), 2)) * Smooth(0, 40, -dz) * Math.Exp(dz / 240);
                            speed *= 1 - 0.45 * shelter;
                        }
                        foreach (var b in D.SHAFT_GROUPS)
                        {
                            double dx = WrapD(x - b.x, T), dz = WrapD(z - b.z, T), d2 = dx * dx + dz * dz;
                            if (d2 > 110 * 110) continue;
                            double g = Math.Exp(-d2 / (2 * 38 * 38)) * (0.55 + 0.45 * Math.Sin(t * 0.6 + b.ph));
                            speed += 0.6 * g; up += 1.3 * g; turb += 0.12 * g;
                        }
                        double len = Math.Sqrt(vx * vx + vz * vz); if (len == 0) len = 1;
                        return (Math.Max(0.15, speed * Clamp(len, 0.55, 1.4)), Math.Atan2(vz, vx), Math.Min(1, turb), up, 0);
                    };
                case "prismatic-salt-flats":
                    return (x, z, t) =>
                    {
                        double dir = -Math.PI / 2 + 0.38 * Math.Sin(K1 * x + 0.05 * t) + 0.22 * Math.Sin(2 * K1 * z - 0.031 * t + 1.3) + 0.12 * Math.Sin(t * TAU / 90);
                        double speed = 1.15 + 0.15 * Math.Sin(K1 * (x + z) + 0.04 * t);
                        foreach (var g in D.GATES)
                        {
                            double dx = WrapD(x - g.x, T), dz = WrapD(z - g.z, T), d2 = dx * dx + dz * dz;
                            if (d2 < 90 * 90) speed += 0.25 * Math.Exp(-d2 / (2 * 35 * 35));
                        }
                        return (speed, dir, 0.02, 0, 0);
                    };
                case "astral-coral-reverie":
                    return (x, z, t) =>
                    {
                        double lee = 0;
                        foreach (var o in D.HEROES) { double d = Dist(x, z, o.x, o.z, T) - (o.h * 0.15 + 6); if (d < 90) lee = Math.Max(lee, 1 - Math.Max(0, d) / 90); }
                        double dir = -Math.PI / 2 + 0.14 * Math.Sin(K1 * x + 0.01 * t) + 0.08 * Math.Sin(K1 * 2 * z - 0.013 * t) + 0.05 * Math.Sin(t * TAU / 90);
                        return (1.0 + 0.07 * Math.Sin(K1 * 2 * (x - z) + 0.02 * t) - 0.18 * lee, dir, 0.03 + 0.08 * lee, 0, 0);
                    };
                case "clockwork-lotus":
                {
                    const double RING_WL = 46;
                    return (x, z, t) =>
                    {
                        double dx = WrapD(x, T), dz = WrapD(z, T), rd = Math.Sqrt(dx * dx + dz * dz), outA = Math.Atan2(dz, dx);
                        double edge = Math.Max(Math.Abs(dx), Math.Abs(dz)), fade = edge < 900 ? 1 : edge > 1150 ? 0 : 1 - (edge - 900) / 250;
                        double pulse = Math.Pow(0.5 + 0.5 * Math.Sin(rd / RING_WL * TAU - t * 1.6 * 0.35), 3) * Math.Exp(-rd / 900) * fade;
                        double bas = -Math.PI / 2 + 0.18 * Math.Sin(K1 * x + 0.008 * t) + 0.1 * Math.Sin(K1 * 2 * z);
                        double d = bas + Math.Atan2(Math.Sin(outA - bas), Math.Cos(outA - bas)) * 0.55 * pulse;
                        double lee = 0; foreach (var o in D.LOTUS) { double q = Dist(x, z, o.x, o.z, T) - o.pad; if (q < 50) lee = Math.Max(lee, 1 - Math.Max(0, q) / 50); }
                        return (0.85 + 0.35 * pulse - 0.2 * lee, d, 0.03 + 0.1 * pulse + 0.06 * lee, 0, 0);
                    };
                }
                case "chromatic-mirage":
                {
                    const double START_X = 380, START_W = 95, HW_MIN = 72, HW_MAX = 72 + 60 + 170;
                    double Zc(double x) => 300 * Math.Sin(K1 * x) + 110 * Math.Sin(2 * K1 * x + 0.7) + 40 * Math.Sin(3 * K1 * x + 2);
                    double Zcd(double x) => 300 * K1 * Math.Cos(K1 * x) + 220 * K1 * Math.Cos(2 * K1 * x + 0.7) + 120 * K1 * Math.Cos(3 * K1 * x + 2);
                    double Hw(double x) { double s = 72 + 60 * (0.5 + 0.5 * Math.Sin(3 * K1 * x + 1.3)); foreach (var p in D.POOLS) s += 170 * Math.Exp(-Math.Pow(WrapD(x - p, T) / 150, 2)); return s + START_W * Math.Exp(-Math.Pow(WrapD(x - START_X, T) / 170, 2)); }
                    return (x, z, t) =>
                    {
                        double w = Hw(x), squeeze = (HW_MAX - w) / (HW_MAX - HW_MIN), bend = Math.Atan(Zcd(x));
                        double o = Math.Abs(WrapD(z - Zc(x), T)), wallLee = Smooth(w - 30, w, o);
                        return (0.72 + 0.75 * squeeze * squeeze + 0.05 * Math.Sin(K1 * 5 * x - 0.06 * t) - 0.2 * wallLee, -Math.PI / 2 + 0.5 * bend + 0.06 * Math.Sin(t * TAU / 50), 0.03 + 0.1 * squeeze + 0.15 * wallLee, 0, 0);
                    };
                }
            }
            return null;
        }

        public static Func<float, float, float, FantasyWind> ForView(string id, string dataJson, float tile)
        {
            var f = Create(id, dataJson, tile);
            if (f == null) return null;
            return (x, z, t) => { var r = f(x, z, t); return W(r.speed, r.direction, r.turbulence, r.updraft, r.drag); };
        }
    }
}
