// Foils.cs — foil catalogue (foils.js): one source of truth for the physics force segments and the boat meshes.
// Boat-local frame: +x bow, +y up, +z starboard. Each foil is described for the STARBOARD side; port mirrors z -> -z.
using System;
using System.Collections.Generic;

namespace FoilLab.Sim
{
    public enum FoilKind { Strut, Wing }
    public enum FoilType { J, Z, T, N }

    /// <summary>One straight segment of a foil polyline (template form, as foils.js builds it).</summary>
    public sealed class FoilSegDef
    {
        public V3 A, B;
        public double Chord;
        public FoilKind Kind;
        public bool Elevator;   // rudder T elevator
        public bool Flap;       // class main wings: the ride-height flap acts on them
        public FoilSegDef(V3 a, V3 b, double chord, FoilKind kind, bool elevator = false, bool flap = false)
        { A = a; B = b; Chord = chord; Kind = kind; Elevator = elevator; Flap = flap; }
    }

    public sealed class FoilDef
    {
        public string Id, Name, Blurb;
        public List<FoilSegDef> Segments = new List<FoilSegDef>();
        public bool Centre;     // one centreline appendage (not mirrored)
    }

    /// <summary>Canting / retracting boards (AC75 arms, AC50 and IMOCA retracting boards).</summary>
    public sealed class CantParams
    {
        public bool Arms;       // false: 'retract' (slides YOffset up its case); true: 'arms' (swings about Pivot)
        public double YOffset = 2.4, UpKt = 12, DownKt = 8, Travel = 1.5, BothDownT = 1.0, ArmMass = 0;
        public double PivotZ, PivotY, Raise;      // arms only
        public double ArmCgZ, ArmCgY;             // arms only
    }

    /// <summary>Closed-loop ride-height flap (AC75 / AC50 FCS), with classFoil's defaults.</summary>
    public sealed class RideCtlParams
    {
        public double Target, Kp, Kd, Ki = 0, Kh = 0, Max, Rake0 = 2, HeelT = 0;
        public double Kr = 0.02, Krd = 0.01, Kri = 0.01, RollMax = 0.20, PitchT = 0.8, KpP = 1.0, KdP = 0.4, ElevMax = 0.07;
    }

    public sealed class ClassFoil
    {
        public FoilDef Main, Rudder;
        public double X;
        public CantParams Cant;          // null: fixed boards
        public RakeFlyParams RakeFly;    // null: physics RAKE_FLY
        public RideCtlParams RideCtl;    // null: passive foils
    }

    /// <summary>Data form of constants.js BOAT_CLASSES[id].foil, turned into a ClassFoil by Foils.BuildClassFoil.</summary>
    public sealed class ClassFoilSpec
    {
        public bool Centre;
        public double X;
        public double[][][] Main;        // polylines of [z, y] (starboard)
        public double[][] Chords;
        public FoilKind[][] Kinds;
        public double RudderX, RudderZ, RudderYTop, RudderTipY, RudderChord, ElevSpan, ElevChord;
        public CantSpec Cant;
        public RideCtlParams RideCtl;
        public RakeFlyParams RakeFly;
    }

    public sealed class CantSpec
    {
        public bool Arms;
        public double? YOffset, UpKt, DownKt, Travel, BothDownT, ArmMass;
    }

    public static class Foils
    {
        public const double MAIN_FOIL_X = 0.55;   // main foils at the front crossbar station
        public const double MOUNT_Z = 0.765;      // strut plane, just inboard of the hull side
        const double MOUNT_Y = 0.18;              // where the strut leaves the hull side
        const double D2R = Math.PI / 180;

        // points on a circle in the y–z plane (angles from +z, CCW toward +y) -> [z, y]
        static List<double[]> Arc(double cy, double cz, double r, double a0, double a1, int n)
        {
            var pts = new List<double[]>();
            for (int i = 1; i <= n; i++)
            {
                double a = a0 + (a1 - a0) * ((double)i / n);
                pts.Add(new[] { cz + r * Math.Cos(a), cy + r * Math.Sin(a) });
            }
            return pts;
        }

        static List<FoilSegDef> Build(List<double[]> zy, double[] chords, FoilKind[] kinds)
        {
            var segs = new List<FoilSegDef>();
            for (int i = 0; i < zy.Count - 1; i++)
                segs.Add(new FoilSegDef(new V3(MAIN_FOIL_X, zy[i][1], zy[i][0]), new V3(MAIN_FOIL_X, zy[i + 1][1], zy[i + 1][0]), chords[i], kinds[i]));
            return segs;
        }

        // T foil: vertical strut + fully submerged horizontal wing
        static List<FoilSegDef> MakeT()
        {
            double yW = -0.85, half = 0.38;
            var strut = Build(new List<double[]> { new[] { MOUNT_Z, MOUNT_Y }, new[] { MOUNT_Z, yW } }, new[] { 0.11 }, new[] { FoilKind.Strut });
            var wing = Build(new List<double[]> { new[] { MOUNT_Z - half, yW }, new[] { MOUNT_Z, yW }, new[] { MOUNT_Z + half, yW } },
                new[] { 0.13, 0.13 }, new[] { FoilKind.Wing, FoilKind.Wing });
            strut.AddRange(wing);
            return strut;
        }

        // J foil: vertical strut to y -0.22, then one arc (R 0.56 m) curving inboard and down through 80°
        static List<FoilSegDef> MakeJ()
        {
            double yTop = -0.22, R = 0.56, sweep = 80 * D2R, chord = 0.15;
            int nArc = 8;
            var zy = new List<double[]> { new[] { MOUNT_Z, MOUNT_Y }, new[] { MOUNT_Z, yTop } };
            zy.AddRange(Arc(yTop, MOUNT_Z - R, R, 0, -sweep, nArc));
            var chords = new List<double> { 0.13 }; var kinds = new List<FoilKind> { FoilKind.Strut };
            for (int i = 0; i < nArc; i++) { chords.Add(chord); kinds.Add(FoilKind.Wing); }
            return Build(zy, chords.ToArray(), kinds.ToArray());
        }

        // Z foil: vertical strut, 45° canted inboard-down section (pierces), horizontal inboard tip
        static List<FoilSegDef> MakeZ()
        {
            double yKnee = -0.30, cantLen = 0.58, tipLen = 0.16, cant = 45 * D2R;
            double zC = MOUNT_Z - cantLen * Math.Cos(cant), yC = yKnee - cantLen * Math.Sin(cant);
            var zy = new List<double[]> { new[] { MOUNT_Z, MOUNT_Y }, new[] { MOUNT_Z, yKnee } };
            int nC = 4;
            for (int i = 1; i <= nC; i++) { double f = (double)i / nC; zy.Add(new[] { MOUNT_Z + (zC - MOUNT_Z) * f, yKnee + (yC - yKnee) * f }); }
            zy.Add(new[] { zC - tipLen * 0.5, yC }); zy.Add(new[] { zC - tipLen, yC });
            var chords = new[] { 0.12, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15 };
            var kinds = new[] { FoilKind.Strut, FoilKind.Wing, FoilKind.Wing, FoilKind.Wing, FoilKind.Wing, FoilKind.Wing, FoilKind.Wing };
            return Build(zy, chords, kinds);
        }

        public static readonly FoilDef J = new FoilDef { Id = "J", Name = "J foil",
            Blurb = "Surface-piercing, self-correcting: the curved arm sweeps inboard and down, so it sheds lift as the boat climbs and leeway loads the leeward foil.",
            Segments = MakeJ() };
        public static readonly FoilDef Z = new FoilDef { Id = "Z", Name = "Z foil",
            Blurb = "Surface-piercing, self-correcting: the 45° canted section sheds lift with height; the flat tip carries the rest.",
            Segments = MakeZ() };
        public static readonly FoilDef T = new FoilDef { Id = "T", Name = "T foil",
            Blurb = "Fully submerged flat wing: lift does not change with height, so without a height controller it climbs, breaches and ventilates.",
            Segments = MakeT() };
        // stock Hobie 14: the asymmetric hulls' lateral plane as a short, long-chord strut per side
        public static readonly FoilDef N = new FoilDef { Id = "N", Name = "No foils",
            Blurb = "Stock Hobie 14: the asymmetric hulls give the grip, nothing lifts. She sails low and flies a hull instead.",
            Segments = Build(new List<double[]> { new[] { MOUNT_Z, MOUNT_Y }, new[] { MOUNT_Z, -0.2 } }, new[] { 1.1 }, new[] { FoilKind.Strut }) };

        public static readonly FoilType[] Types = { FoilType.J, FoilType.Z, FoilType.T, FoilType.N };
        public static FoilDef Get(FoilType t) => t == FoilType.Z ? Z : t == FoilType.T ? T : t == FoilType.N ? N : J;

        /// <summary>Hobie rudder with T elevator. foils.js builds it once at load from the Hobie RUDDER, so it ignores the boat class.</summary>
        public static readonly FoilDef RudderFoil = MakeRudder(new RudderParams());

        static FoilDef MakeRudder(RudderParams r)
        {
            double x = r.X, z = r.Z, yTop = 0.20, yTip = r.TipY, h = r.ElevatorSpan / 2;
            return new FoilDef
            {
                Id = "rudder",
                Segments = new List<FoilSegDef>
                {
                    new FoilSegDef(new V3(x, yTop, z), new V3(x, yTip, z), 0.16, FoilKind.Strut),
                    new FoilSegDef(new V3(x, yTip, z - h), new V3(x, yTip, z), r.ElevatorChord, FoilKind.Wing, elevator: true),
                    new FoilSegDef(new V3(x, yTip, z), new V3(x, yTip, z + h), r.ElevatorChord, FoilKind.Wing, elevator: true),
                },
            };
        }

        /// <summary>Segments mirrored to one side: +1 starboard, -1 port.</summary>
        public static IEnumerable<FoilSegDef> SideSegments(FoilDef foil, int sign)
        {
            foreach (var g in foil.Segments)
                yield return new FoilSegDef(new V3(g.A.x, g.A.y, g.A.z * sign), new V3(g.B.x, g.B.y, g.B.z * sign), g.Chord, g.Kind, g.Elevator, g.Flap);
        }

        /// <summary>foils.js classFoil: a class's appendages in segment form, with the cant and ride-control defaults filled in.</summary>
        public static ClassFoil BuildClassFoil(ClassFoilSpec F)
        {
            if (F == null) return null;
            var main = new FoilDef { Id = "main", Centre = F.Centre };
            for (int li = 0; li < F.Main.Length; li++)
            {
                var line = F.Main[li];
                for (int i = 0; i < line.Length - 1; i++)
                {
                    var kind = F.Kinds[li][i];
                    main.Segments.Add(new FoilSegDef(new V3(F.X, line[i][1], line[i][0]), new V3(F.X, line[i + 1][1], line[i + 1][0]),
                        F.Chords[li][i], kind, flap: kind == FoilKind.Wing));
                }
            }
            var rud = new FoilDef { Id = "rudder", Centre = F.RudderZ == 0 };
            rud.Segments.Add(new FoilSegDef(new V3(F.RudderX, F.RudderYTop, F.RudderZ), new V3(F.RudderX, F.RudderTipY, F.RudderZ), F.RudderChord, FoilKind.Strut));
            if (F.ElevSpan > 0)
            {
                double h = F.ElevSpan / 2;
                rud.Segments.Add(new FoilSegDef(new V3(F.RudderX, F.RudderTipY, F.RudderZ - h), new V3(F.RudderX, F.RudderTipY, F.RudderZ), F.ElevChord, FoilKind.Wing, elevator: true));
                rud.Segments.Add(new FoilSegDef(new V3(F.RudderX, F.RudderTipY, F.RudderZ), new V3(F.RudderX, F.RudderTipY, F.RudderZ + h), F.ElevChord, FoilKind.Wing, elevator: true));
            }
            CantParams cant = null;
            if (F.Cant != null)
            {
                var c = F.Cant;
                cant = new CantParams
                {
                    Arms = c.Arms,
                    YOffset = c.YOffset ?? 2.4, UpKt = c.UpKt ?? 12, DownKt = c.DownKt ?? 8, Travel = c.Travel ?? 1.5,
                    BothDownT = c.BothDownT ?? 1.0, ArmMass = c.ArmMass ?? 0,
                };
                if (cant.Arms)
                {
                    var line = F.Main[0]; var piv = line[0]; var tip = line[line.Length - 1];
                    cant.PivotZ = piv[0]; cant.PivotY = piv[1];
                    cant.Raise = 20 * D2R - Math.Atan2(tip[1] - piv[1], tip[0] - piv[0]);
                    cant.ArmCgZ = tip[0]; cant.ArmCgY = tip[1];
                }
            }
            return new ClassFoil { Main = main, Rudder = rud, X = F.X, Cant = cant, RakeFly = F.RakeFly, RideCtl = F.RideCtl };
        }
    }
}
