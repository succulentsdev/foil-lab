// GeoFrame.cs — areas.js's frame: origin (lat, lon) and the compass bearing of +x (tools/bake_area_dem.py geo_to_latlon, inverted),
// then world scale 0.7. Web frame: +x along the bearing, +z a quarter turn clockwise from it (so north = (cos B, -sin B)).
using System;
using UnityEngine;

namespace FoilLab
{
    public readonly struct GeoFrame
    {
        public readonly double Lat, Lon, BearingDeg;
        const double R = 6371000.0, S = TerrainQueries.S;
        public GeoFrame(double lat, double lon, double bearingDeg) { Lat = lat; Lon = lon; BearingDeg = bearingDeg; }

        // keep in sync with areas.js
        public static GeoFrame? For(string lake)
        {
            switch (lake)
            {
                case "cda": return new GeoFrame(47.67251, -116.80418, 100);
                case "tahoe": return new GeoFrame(39.17, -120.12, 100);
                case "sfbay": return new GeoFrame(37.86, -122.345, 100);
                case "garda": return new GeoFrame(45.845, 10.855, 200);
                case "hoodriver": return new GeoFrame(45.6760, -121.8960, 60);   // Cascade Locks / Bridge of the Gods
            }
            return null;
        }

        /// <summary>World metres in the web frame for a lat / lon (already x 0.7).</summary>
        public Vector2 ToWeb(double lat, double lon)
        {
            double b = BearingDeg * Math.PI / 180, east = (lon - Lon) * Math.PI / 180 * R * Math.Cos(Lat * Math.PI / 180), north = (lat - Lat) * Math.PI / 180 * R;
            return new Vector2((float)((east * Math.Sin(b) + north * Math.Cos(b)) * S), (float)((east * Math.Cos(b) - north * Math.Sin(b)) * S));
        }

        /// <summary>Unit vector in the web frame for a compass bearing (0 = north, 90 = east).</summary>
        public Vector2 Dir(double compassDeg) { double r = (compassDeg - BearingDeg) * Math.PI / 180; return new Vector2((float)Math.Cos(r), (float)Math.Sin(r)); }

        public Vector2 North => new Vector2((float)Math.Cos(BearingDeg * Math.PI / 180), (float)-Math.Sin(BearingDeg * Math.PI / 180));
    }
}
