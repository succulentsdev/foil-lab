// HobieRig.cs — the Hobie's standing rigging, mainsheet, jib sheet and tiller gear as boat.js's update() places them (phase 6b-2):
// hounds ring, mast cap, windex, shrouds and their adjusters, forestay, jib halyard, clew block, traveller car and block, the four
// mainsheet rods, jib clew ring, fairlead and two sheet rods, the rudder pivots' angle and the tiller bar with its joint. Pure maths
// in the boat frame; rods are given by their two ends and radius (boat.js's setRod: a unit cylinder from a to b). Replayed against
// boat.js by BoatSailsParityTests (the `R` records). Needs the sails' state (HobieSails) for the mast bend, clew and jib clew.
// The crew-driven parts (sheet tail, tiller extension and knob, trapeze wires) follow HobieCrew; the battens are in HobieSails.
using System;

namespace FoilLab.Sim
{
    public struct Rod
    {
        public double Ax, Ay, Az, Bx, By, Bz, Radius; public bool Visible;
        public Rod(double ax, double ay, double az, double bx, double by, double bz, double r)
        {
            Ax = ax; Ay = ay; Az = az; Bx = bx; By = by; Bz = bz; Radius = r;
            double dx = bx - ax, dy = by - ay, dz = bz - az;
            Visible = Math.Sqrt(dx * dx + dy * dy + dz * dz) > 1e-5;   // setRod hides a degenerate rod
        }
    }

    public sealed class HobieRig
    {
        // constants.js: RIG.houndsY, RIG.mastTopY, RIG.shrouds, RIG.forestayTack, RIG.jibHead; HULL.tramY, HULL.crossbarX[1]; RUDDER
        const double HoundsY = 5.88, MastTopY = 7.36, TramY = 0.58, RearX = -1.55;
        static readonly double[] CbY1 = { 0.58 - 0.012 };
        const double JibHeadX = 0.80, JibHeadY = 5.83;
        const double ForestayX = 2.05, ForestayY = 0.70;
        static readonly double[][] Shroud = { new[] { -0.15, 0.47, 1.16 }, new[] { -0.15, 0.47, -1.16 } };
        /// <summary>The rudder pivots (extract_boat.mjs root.pivots): position and tiller arm tip, starboard then port.</summary>
        public double[][] PivotPos = { new[] { -2.195, 0, 0.92 }, new[] { -2.195, 0, -0.92 } };
        public double[][] ArmTip = { new[] { 0.29, 0.65, -0.21 }, new[] { 0.29, 0.65, 0.21 } };

        public (double x, double y, double z) Hounds, MastCap, Windex, ClewBlock, TravCar, TravBlock, TillerUJ, JibFairlead, JibClewRing;
        public double MastCapYaw, WindexYaw, RudderYaw;
        public Rod ShroudS, ShroudP, AdjusterS, AdjusterP, Forestay, JibHalyard, TillerBar, Sheet0, Sheet1, Sheet2, Sheet3, JibSheet1, JibSheet2;
        /// <summary>The traveller block (the crew's mainsheet tail starts here).</summary>
        public (double x, double y, double z) Car => TravBlock;
        /// <summary>The three telltale rods on the main's leech (from HobieSails).</summary>
        public readonly Rod[] Telltales = new Rod[3];
        /// <summary>Crew-driven (null crew leaves them unset): trapeze wires and their rings, tiller extension and knob, mainsheet tail.</summary>
        public readonly Rod[] TrapWire = new Rod[2]; public readonly (double x, double y, double z)[] TrapRing = new (double, double, double)[2];
        public Rod Extension, SheetTail; public (double x, double y, double z) ExtKnob;
        public (double x, double y, double z)[] RudderTips = new (double, double, double)[2];

        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;

        /// <summary>boat.js update(): rudder = S.rudder (three rotation.y, rad: -RudderDeg in radians), awaLocal = S.wind.awaLocal.</summary>
        public void Update(HobieSails sails, double rudder, double awaLocal, HobieCrew crew = null)
        {
            var h = sails.MastAxis(HoundsY); Hounds = (h.x, h.y, h.z);
            var tip = sails.MastAxis(MastTopY);
            MastCap = (tip.x, tip.y + 0.02, tip.z); MastCapYaw = sails.MastRotation;
            Windex = (tip.x, tip.y + 0.045, tip.z); WindexYaw = -awaLocal;

            for (int i = 0; i < 3; i++) Telltales[i] = sails.Telltales[i];

            // standing rigging
            for (int i = 0; i < 2; i++)
            {
                var c = Shroud[i];
                var rod = new Rod(h.x, h.y, h.z, c[0], c[1], c[2], 0.0032);
                double t = 0.035;   // adjuster: c lerp hounds 0.035
                var adj = new Rod(c[0], c[1], c[2], c[0] + (h.x - c[0]) * t, c[1] + (h.y - c[1]) * t, c[2] + (h.z - c[2]) * t, 0.009);
                if (i == 0) { ShroudS = rod; AdjusterS = adj; } else { ShroudP = rod; AdjusterP = adj; }
            }
            Forestay = new Rod(h.x + 0.03, h.y - 0.02, h.z, ForestayX, ForestayY, 0, 0.0032);
            JibHalyard = new Rod(JibHeadX, JibHeadY, 0, h.x + 0.03, h.y + 0.03, h.z, 0.0025);

            // clew + traveller + mainsheet tackle (updateMain)
            var clew = sails.Clew;
            ClewBlock = (clew.x, clew.y - 0.03, clew.z);
            double carZ = Clamp(clew.z, -0.78, 0.78);
            TravCar = (RearX, CbY1[0] + 0.055, carZ);
            TravBlock = (RearX, CbY1[0] + 0.10, carZ);
            for (int i = 0; i < 4; i++)
            {
                double off = (i - 1.5) * 0.012;
                var r = new Rod(TravBlock.x + off, TravBlock.y, TravBlock.z, ClewBlock.x + off, ClewBlock.y, ClewBlock.z, 0.003);
                if (i == 0) Sheet0 = r; else if (i == 1) Sheet1 = r; else if (i == 2) Sheet2 = r; else Sheet3 = r;
            }

            // jib clew ring, fairlead and sheet (updateJibRest)
            var jc = sails.JibClew; JibClewRing = (jc.x, jc.y, jc.z);
            double lee = sails.JibLeeSign;
            JibFairlead = (-0.28, TramY + 0.04, lee * 0.62);
            JibSheet1 = new Rod(jc.x, jc.y, jc.z, JibFairlead.x, JibFairlead.y, JibFairlead.z, 0.0032);
            JibSheet2 = new Rod(JibFairlead.x, JibFairlead.y, JibFairlead.z, -0.62, TramY + 0.03, lee * 0.18, 0.0032);

            // rudders: the pivots turn by `rud` about y (three's rotation.y: x' = x cos + z sin, z' = -x sin + z cos); the tiller bar joins the arm tips
            double rud = Clamp(double.IsFinite(rudder) ? rudder : 0, -0.6, 0.6);
            RudderYaw = rud;
            double cr = Math.Cos(rud), sr = Math.Sin(rud);
            for (int i = 0; i < 2; i++)
            {
                var a = ArmTip[i]; var p = PivotPos[i];
                RudderTips[i] = (a[0] * cr + a[2] * sr + p[0], a[1] + p[1], -a[0] * sr + a[2] * cr + p[2]);
            }
            var t0 = RudderTips[0]; var t1 = RudderTips[1];
            TillerBar = new Rod(t0.Item1, t0.Item2, t0.Item3, t1.Item1, t1.Item2, t1.Item3, 0.011);
            TillerUJ = ((t0.Item1 + t1.Item1) / 2, (t0.Item2 + t1.Item2) / 2, (t0.Item3 + t1.Item3) / 2);

            // the crew-driven parts (boat.js update(), after updateCrew)
            if (crew == null) return;
            for (int i = 0; i < 2; i++)
            {
                double sgn = i == 0 ? 1 : -1; var c = Shroud[i];
                double sx = h.x + (c[0] - h.x) * 0.78, sy = h.y + (c[1] - h.y) * 0.78, sz = h.z + (c[2] - h.z) * 0.78 - sgn * 0.04;   // stowed along the shroud
                double w = (int)sgn == crew.Side ? crew.TrapW : 0;
                double ex = sx + (crew.Hook.x - sx) * w, ey = sy + (crew.Hook.y - sy) * w, ez = sz + (crew.Hook.z - sz) * w;
                TrapWire[i] = new Rod(h.x, h.y - 0.04, h.z, ex, ey, ez, 0.0028);
                TrapRing[i] = (ex, ey, ez);
            }
            var uj = TillerUJ; var hand = crew.HandLPoint;
            double dx = hand.x - uj.Item1, dy = hand.y - uj.Item2, dz = hand.z - uj.Item3;
            double len = Math.Sqrt(dx * dx + dy * dy + dz * dz), ext = Math.Max(len + 0.12, 0.3), inv = len == 0 ? 0 : 1 / len;
            ExtKnob = (uj.Item1 + dx * inv * ext, uj.Item2 + dy * inv * ext, uj.Item3 + dz * inv * ext);
            Extension = new Rod(uj.Item1, uj.Item2, uj.Item3, ExtKnob.x, ExtKnob.y, ExtKnob.z, 0.011);
            SheetTail = new Rod(TravBlock.x, TravBlock.y, TravBlock.z, crew.HandRPoint.x, crew.HandRPoint.y, crew.HandRPoint.z, 0.0035);   // main.car is the traveller block
        }
    }
}
