// BoatClasses.cs — constants.js BOAT_CLASSES. Each class starts from the Hobie 14 Turbo values and overrides keys in place,
// as physics.setBoatClass does (Object.assign over the Hobie snapshot). Sources and reasoning for every number are in the
// comments of constants.js; they are repeated here only where the port needs them.
using System;

namespace FoilLab.Sim
{
    public static class BoatClasses
    {
        public static readonly string[] Ids = { "hobie", "hobie16", "nacra17", "ilca", "49er", "skiff18", "imoca", "ac75", "ac50", "jclass" };

        /// <summary>A complete parameter set for a class id (unknown ids fall back to the Hobie, as setBoatClass does).</summary>
        public static BoatParams Create(string id)
        {
            BoatParams p;
            switch (id)
            {
                case "hobie16": p = Hobie16(); break;
                case "ilca": p = Ilca(); break;
                case "ac75": p = Ac75(); break;
                case "ac50": p = Ac50(); break;
                case "nacra17": p = Nacra17(); break;
                case "imoca": p = Imoca(); break;
                case "49er": p = FortyNiner(); break;
                case "skiff18": p = Skiff18(); break;
                case "jclass": p = JClass(); break;
                default: p = new BoatParams(); break;
            }
            // scaling rule: heave damping per buoyancy point from the point stiffness and the mass it carries (ζ ≈ 0.5)
            double? zeta = p.Hydro.BuoyZeta;
            if (zeta.HasValue && zeta.Value != 0)
            {
                int nz = p.Hull.SpringPointsZ != null ? p.Hull.SpringPointsZ.Length : 2;
                int n = p.Hull.SpringPointsX.Length * nz;
                double kPt = p.Hull.WaterplaneStiffness / n;
                p.Hydro.BuoyDamp = 2 * zeta.Value * Math.Sqrt(kPt * p.Mass.Total / n);
            }
            return p;
        }

        static double[][] ZY(params double[][] pts) => pts;
        static double[] P(double z, double y) => new[] { z, y };
        const FoilKind S = FoilKind.Strut, W = FoilKind.Wing;

        static BoatParams Hobie16()
        {
            var p = new BoatParams { Id = "hobie16", Name = "Hobie 16", Short = "H16", Sub = "Beach cat, no foils", Mode = "displacement" };
            p.Mass.Total = 213; p.Mass.Crew = 68; p.Mass.Ipitch = 550; p.Mass.Iroll = 285;
            var h = p.Hull; h.Count = 2; h.Length = 5.04; h.HalfLength = 2.52; h.CentreZ = 1.005; h.BeamOverall = 2.41; h.Depth = 0.57; h.DeckY = 0.57; h.TramY = 0.85;
            h.RockerBow = 0.18; h.RockerStern = 0.185; h.WaterplaneStiffness = 19000; h.SpringPointsX = new[] { 1.6, 0.0, -1.6 }; h.CrossbarX = new[] { 0.49, -1.52 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 13.94; r.JibArea = 5.12; r.MainCE = new V3(-0.36, 3.97, 0); r.JibCE = new V3(1.24, 3.1, 0); r.MastX = 0.49; r.MastBaseY = 0.90; r.MastTopY = 8.96; r.CeAftX = 0;
            var c = p.Crew; c.LeverTramp = 0.7; c.LeverHike = 1.5; c.LeverTrapeze = 2.3; c.XMin = -1.5; c.XMax = 0.3; c.CgBoatX = -0.15; c.CgBoatY = 0.75;
            var u = p.Rudder; u.X = -2.59; u.Z = 1.005; u.TipY = -0.45; u.ElevatorSpan = 0; u.ElevatorChord = 0.095; u.ElevatorRake = 0;
            p.Hydro.HullWetAreaPt = 0.62; p.Hydro.PlatformCdA = 1.3;
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                X = 0.49, Main = new[] { ZY(P(0.83, 0.20), P(0.83, -0.22)) }, Chords = new[] { new[] { 1.3 } }, Kinds = new[] { new[] { S } },
                RudderX = -2.59, RudderZ = 1.005, RudderYTop = 0.25, RudderTipY = -0.45, RudderChord = 0.22, ElevSpan = 0, ElevChord = 0,
            });
            return p;
        }

        static BoatParams Ilca()
        {
            var p = new BoatParams { Id = "ilca", Name = "ILCA 7 (Laser)", Short = "ILCA", Sub = "Dinghy, no foils", Mode = "displacement-planing" };
            p.Mass.Total = 138; p.Mass.Crew = 79; p.Mass.Ipitch = 180; p.Mass.Iroll = 120;
            var h = p.Hull; h.Count = 1; h.Length = 4.23; h.HalfLength = 2.115; h.CentreZ = 0; h.BeamOverall = 1.39; h.Depth = 0.40; h.DeckY = 0.40; h.TramY = 0.40;
            h.RockerBow = 0.16; h.RockerStern = 0.03; h.WaterplaneStiffness = 24000; h.SpringPointsX = new[] { 1.3, 0.0, -1.4 };
            h.SpringPointsZ = new[] { -0.42, 0, 0.42 }; h.SpringWeightsZ = new[] { 0.16, 0.68, 0.16 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 7.06; r.JibArea = 0; r.MainCE = new V3(-0.25, 2.75, 0); r.JibCE = new V3(0.8, 1.5, 0); r.MastX = 0.75; r.MastTopY = 6.45; r.CeAftX = 0;
            var c = p.Crew; c.LeverTramp = 0.25; c.LeverHike = 0.95; c.LeverTrapeze = 1.25; c.XMin = -1.5; c.XMax = 0.1; c.CgBoatX = -0.1; c.CgBoatY = 0.25;
            c.AutoHike = new AutoHikeParams { UpwindDeg = 13, ReachDeg = 4, Rate = 0.12, Min = 0.2 };
            var u = p.Rudder; u.X = -2.15; u.Z = 0; u.TipY = -0.68; u.ElevatorSpan = 0; u.ElevatorChord = 0.1; u.ElevatorRake = 0;
            var y = p.Hydro; y.WaveHump = 0.045; y.WaveHumpFr = 0.42; y.WaveHumpW = 0.12; y.WaveBase = 0.008; y.HullWetAreaPt = 0.32; y.RefDraft = 0.08; y.BuoyZeta = 0.5;
            y.PlatformCdA = 0.70; y.AutoEaseStartDeg = 18; y.YawRateMax = 0.5; y.TurnHeelGain = 0.5;
            y.Planing = new PlaningParams { LiftK = 1.6, FrStart = 0.45, FrFull = 0.75, XCP = 0.1, Cl0 = 0.06, ClPitch = 0.8, PitchMax = 0.14, PitchBias = 0.5, TrimEq = 0.07 };
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                Centre = true, X = 0.10, Main = new[] { ZY(P(0, 0.05), P(0, -0.82)) }, Chords = new[] { new[] { 0.26 } }, Kinds = new[] { new[] { S } },
                RudderX = -2.15, RudderZ = 0, RudderYTop = 0.15, RudderTipY = -0.68, RudderChord = 0.22, ElevSpan = 0, ElevChord = 0,
            });
            return p;
        }

        static BoatParams Ac75()
        {
            var p = new BoatParams { Id = "ac75", Name = "AC75", Short = "AC75", Sub = "Foiling monohull", Mode = "active-foil" };
            p.Mass.Total = 6900; p.Mass.Crew = 700; p.Mass.Ipitch = 240000; p.Mass.Iroll = 95000;
            var h = p.Hull; h.Count = 1; h.Length = 20.7; h.HalfLength = 10.35; h.CentreZ = 0; h.BeamOverall = 5.0; h.Depth = 1.8; h.DeckY = 1.8; h.TramY = 1.9;
            h.RockerBow = 0.9; h.RockerStern = 0.12; h.WaterplaneStiffness = 300000; h.SpringPointsX = new[] { 7.0, 0.0, -7.5 };
            h.SpringPointsZ = new[] { -1.75, 0, 1.75 }; h.SpringWeightsZ = new[] { 0.15, 0.70, 0.15 };
            var r = p.Rig; r.Type = "double-wing"; r.Trim = SailTrim.Awa; r.MainArea = 145; r.JibArea = 85; r.MainCE = new V3(-1.0, 13.0, 0); r.JibCE = new V3(5.8, 9.5, 0);
            r.MastX = 1.8; r.MastTopY = 28.5; r.CeAftX = 0;
            r.Polar = new SailPolar { ClMax = 1.65, AlphaPeak = 0.28, Cd0 = 0.028, KInduced = 0.048, LuffAlpha = 0.03 };
            var c = p.Crew; c.LeverTramp = 1.45; c.LeverHike = 1.45; c.LeverTrapeze = 1.45; c.XMin = -3.0; c.XMax = 1.0; c.CgBoatX = -0.6; c.CgBoatY = 1.2;
            var u = p.Rudder; u.X = -10.0; u.Z = 0; u.TipY = -2.8; u.ElevatorSpan = 2.1; u.ElevatorChord = 0.28; u.ElevatorRake = 0;
            var y = p.Hydro; y.HullLatK = 1.0;
            y.WaveHump = 0.02; y.WaveHumpFr = 0.55; y.WaveHumpW = 0.20; y.WaveBase = 0.0; y.HullWetAreaPt = 6.7; y.RefDraft = 0.35; y.BuoyZeta = 0.5;
            y.PlatformCdA = 4.2; y.Cd0 = 0.0045; y.KInduced = 0.045; y.WingCL0 = 0.25; y.AutoEaseStartDeg = 3.5; y.AutoEaseDispDeg = 16; y.TwistCE = 0.6; y.YawRateMax = 0.18; y.TurnHeelGain = 0.3;
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                X = 1.0,
                Cant = new CantSpec { Arms = true, UpKt = 12, DownKt = 8, Travel = 2.0, BothDownT = 2.5, ArmMass = 1350 },
                RideCtl = new RideCtlParams { Target = 1.45, Kp = 0.10, Kd = 0.08, Ki = 0.04, Kh = 0, Max = 0.14, Rake0 = 2, HeelT = 0, PitchT = 0.8 },
                Main = new[] { ZY(P(2.3, 0.5), P(2.8, -0.567), P(3.3, -1.633), P(3.8, -2.7)), ZY(P(1.8, -2.7), P(3.8, -2.7), P(5.8, -2.7)) },
                Chords = new[] { new[] { 0.6, 0.6, 0.6 }, new[] { 0.5, 0.5 } }, Kinds = new[] { new[] { S, S, S }, new[] { W, W } },
                RudderX = -10.0, RudderZ = 0, RudderYTop = 0.4, RudderTipY = -2.8, RudderChord = 0.45, ElevSpan = 2.1, ElevChord = 0.28,
            });
            return p;
        }

        static BoatParams Ac50()
        {
            var p = new BoatParams { Id = "ac50", Name = "AC50", Short = "AC50", Sub = "Foiling wing cat", Mode = "active-foil" };
            p.Mass.Total = 2400; p.Mass.Crew = 550; p.Mass.Ipitch = 42000; p.Mass.Iroll = 28000;
            var h = p.Hull; h.Count = 2; h.Length = 15.0; h.HalfLength = 7.5; h.CentreZ = 3.9; h.BeamOverall = 8.48; h.Depth = 1.3; h.DeckY = 1.3; h.TramY = 1.35;
            h.RockerBow = 0.5; h.RockerStern = 0.1; h.WaterplaneStiffness = 165000; h.SpringPointsX = new[] { 5.2, 0.0, -5.4 };
            var r = p.Rig; r.Type = "wing"; r.Trim = SailTrim.Awa; r.MainArea = 102; r.JibArea = 28; r.MainCE = new V3(-0.5, 11.5, 0); r.JibCE = new V3(4.5, 8.0, 0);
            r.MastX = 1.0; r.MastTopY = 23.6; r.CeAftX = 0;
            r.Polar = new SailPolar { ClMax = 1.75, AlphaPeak = 0.28, Cd0 = 0.025, KInduced = 0.045, LuffAlpha = 0.02 };
            var c = p.Crew; c.LeverTramp = 3.6; c.LeverHike = 3.9; c.LeverTrapeze = 4.1; c.XMin = -2.5; c.XMax = 1.0; c.CgBoatX = -0.4; c.CgBoatY = 1.2;
            var u = p.Rudder; u.X = -7.2; u.Z = 3.9; u.TipY = -2.2; u.ElevatorSpan = 1.2; u.ElevatorChord = 0.22; u.ElevatorRake = 0;
            var y = p.Hydro; y.WaveHump = 0.02; y.WaveHumpFr = 0.60; y.WaveHumpW = 0.18; y.WaveBase = 0.0; y.HullWetAreaPt = 9; y.RefDraft = 0.25; y.BuoyZeta = 0.5;
            y.PlatformCdA = 3.2; y.Cd0 = 0.0045; y.KInduced = 0.045; y.WingCL0 = 0.22; y.AutoEaseStartDeg = 5; y.AutoEaseDispDeg = 9; y.TwistCE = 0.6; y.YawRateMax = 0.25; y.TurnHeelGain = 0.3;
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                X = 1.0,
                Cant = new CantSpec { Arms = false, YOffset = 2.4, UpKt = 12, DownKt = 9, Travel = 1.5, BothDownT = 1.0 },
                RideCtl = new RideCtlParams { Target = 1.25, Kp = 0.12, Kd = 0.08, Ki = 0.05, Kh = 0, Max = 0.14, Rake0 = 2, HeelT = 2, PitchT = 0.8 },
                Main = new[] { ZY(P(3.9, 0.6), P(3.9, -0.8), P(3.9, -2.2)), ZY(P(3.9, -2.2), P(2.95, -2.25), P(2.0, -2.3)) },
                Chords = new[] { new[] { 0.42, 0.42 }, new[] { 0.42, 0.42 } }, Kinds = new[] { new[] { S, S }, new[] { W, W } },
                RudderX = -7.2, RudderZ = 3.9, RudderYTop = 0.3, RudderTipY = -2.2, RudderChord = 0.3, ElevSpan = 1.2, ElevChord = 0.22,
            });
            return p;
        }

        static BoatParams Nacra17()
        {
            var p = new BoatParams { Id = "nacra17", Name = "Nacra 17", Short = "N17", Sub = "Foiling Olympic cat", Mode = "foil" };
            p.Mass.Total = 271; p.Mass.Crew = 130; p.Mass.Ipitch = 760; p.Mass.Iroll = 446;
            var h = p.Hull; h.Count = 2; h.Length = 5.25; h.HalfLength = 2.625; h.CentreZ = 1.115; h.BeamOverall = 2.59; h.Depth = 0.53; h.DeckY = 0.53; h.TramY = 0.62;
            h.RockerBow = 0.15; h.RockerStern = 0.12; h.WaterplaneStiffness = 29000; h.SpringPointsX = new[] { 1.7, 0.0, -1.7 }; h.CrossbarX = new[] { 0.03, -2.1 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 14.65; r.JibArea = 4.0; r.MainCE = new V3(-0.85, 3.95, 0); r.JibCE = new V3(1.4, 2.9, 0); r.MastX = 0.03; r.MastBaseY = 0.60; r.MastTopY = 9.2; r.CeAftX = 0;
            var c = p.Crew; c.LeverTramp = 0.8; c.LeverHike = 1.4; c.LeverTrapeze = 2.1; c.XMin = -1.6; c.XMax = 0.3; c.CgBoatX = -0.6; c.CgBoatY = 0.75;
            var u = p.Rudder; u.X = -2.685; u.Z = 1.115; u.TipY = -0.85; u.ElevatorSpan = 0.80; u.ElevatorChord = 0.10; u.ElevatorRake = -3.5 * Math.PI / 180;
            var y = p.Hydro; y.HullWetAreaPt = 0.6; y.PlatformCdA = 1.3; y.AutoEaseStartDeg = 8.5; y.YawRateMax = 0.4; y.TurnHeelGain = 0.3;
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                X = -0.62,
                Main = new[] { ZY(P(1.132, 0.41), P(1.132, -0.15), P(1.109, -0.335), P(1.040, -0.510), P(0.930, -0.662), P(0.787, -0.781), P(0.618, -0.862), P(0.434, -0.898)) },
                Chords = new[] { new[] { 0.15, 0.21, 0.21, 0.21, 0.21, 0.21, 0.21 } }, Kinds = new[] { new[] { S, W, W, W, W, W, W } },
                RudderX = -2.685, RudderZ = 1.115, RudderYTop = 0.32, RudderTipY = -0.85, RudderChord = 0.18, ElevSpan = 0.80, ElevChord = 0.10,
            });
            return p;
        }

        static BoatParams Imoca()
        {
            var p = new BoatParams { Id = "imoca", Name = "IMOCA 60", Short = "IMOCA", Sub = "Foiling ocean racer", Mode = "foil" };
            p.Mass.Total = 8500; p.Mass.Crew = 3000; p.Mass.Ipitch = 2.4e5; p.Mass.Iroll = 1.4e5;
            var h = p.Hull; h.Count = 1; h.Length = 17.6; h.HalfLength = 8.8; h.CentreZ = 0; h.BeamOverall = 5.7; h.Depth = 2.2; h.DeckY = 2.2; h.TramY = -3.5; h.GlbWaterlineY = 0.40;
            h.RockerBow = 1.08; h.RockerStern = 0.26; h.WaterplaneStiffness = 4.3e5; h.SpringPointsX = new[] { 5.5, 0.0, -6.5 };
            h.SpringPointsZ = new[] { -2.0, 0, 2.0 }; h.SpringWeightsZ = new[] { 0.2, 0.6, 0.2 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 170; r.JibArea = 130; r.MainCE = new V3(-4.1, 12.0, 0); r.JibCE = new V3(2.4, 10.5, 0); r.MastX = -0.75; r.MastBaseY = 2.4; r.MastTopY = 29.6; r.CeAftX = 0;
            var c = p.Crew; c.LeverTramp = 0.1; c.LeverHike = 1.6; c.LeverTrapeze = 2.65; c.XMin = -1.8; c.XMax = -1.4; c.CgBoatX = -1.0; c.CgBoatY = 2.0;
            c.AutoHike = new AutoHikeParams { UpwindDeg = 15, ReachDeg = 12, Rate = 0.15, Min = 0 };   // = the canting ram
            var u = p.Rudder; u.X = -9.3; u.Z = 1.55; u.TipY = -1.6; u.ElevatorSpan = 0; u.ElevatorChord = 0.1; u.ElevatorRake = 0;
            var y = p.Hydro; y.WaveHump = 0.04; y.WaveHumpFr = 0.42; y.WaveHumpW = 0.12; y.WaveBase = 0.010; y.HullWetAreaPt = 4.5; y.RefDraft = 0.4; y.BuoyZeta = 0.5;
            y.PlatformCdA = 12; y.AutoEaseStartDeg = 22; y.AutoEaseDispDeg = 22; y.YawRateMax = 0.15; y.TurnHeelGain = 0.3; y.HullCf = 0.0055; y.Cd0 = 0.013;
            y.Planing = new PlaningParams { LiftK = 1.4, FrStart = 0.45, FrFull = 0.85, XCP = -0.5, Cl0 = 0.05, ClPitch = 0.6, PitchMax = 0.08, PitchBias = 0.5, TrimEq = 0.04 };
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                X = -0.1,
                Cant = new CantSpec { Arms = false, YOffset = 2.0, UpKt = 6, DownKt = 4, Travel = 4.0, BothDownT = 3.0 },
                Main = new[]
                {
                    ZY(P(2.774, 1.113), P(3.174, 0.272), P(3.826, -0.381), P(4.724, -0.559), P(5.523, -0.144), P(5.912, 0.487), P(6.081, 1.211), P(6.15, 1.829)),
                    ZY(P(0.02, 0.0), P(0.02, -4.1)),
                },
                Chords = new[] { new[] { 0.62, 0.62, 0.60, 0.55, 0.51, 0.45, 0.37 }, new[] { 0.40 } },
                Kinds = new[] { new[] { W, W, W, W, W, W, W }, new[] { S } },
                RudderX = -9.3, RudderZ = 1.55, RudderYTop = 0.95, RudderTipY = -1.6, RudderChord = 0.45, ElevSpan = 0, ElevChord = 0,
            });
            return p;
        }

        static BoatParams FortyNiner()
        {
            var p = new BoatParams { Id = "49er", Name = "49er", Short = "49er", Sub = "Twin-trapeze skiff", Mode = "displacement-planing" };
            p.Mass.Total = 280; p.Mass.Crew = 155; p.Mass.Ipitch = 500; p.Mass.Iroll = 200;
            var h = p.Hull; h.Count = 1; h.Length = 4.6; h.HalfLength = 2.3; h.CentreZ = 0; h.BeamOverall = 1.93; h.Depth = 0.47; h.DeckY = 0.47; h.TramY = 0.50;
            h.RockerBow = 0.18; h.RockerStern = 0.02; h.WaterplaneStiffness = 25000; h.SpringPointsX = new[] { 1.4, 0.0, -1.6 };
            h.SpringPointsZ = new[] { -0.68, 0, 0.68 }; h.SpringWeightsZ = new[] { 0.16, 0.68, 0.16 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 16.1; r.JibArea = 5.1; r.MainCE = new V3(-0.35, 3.7, 0); r.JibCE = new V3(1.45, 2.6, 0); r.MastX = 0.60; r.MastBaseY = 0.47; r.MastTopY = 8.2; r.CeAftX = 0;
            var c = p.Crew; c.LeverTramp = 1.0; c.LeverHike = 1.45; c.LeverTrapeze = 2.2; c.XMin = -1.6; c.XMax = 0.4; c.CgBoatX = -0.3; c.CgBoatY = 0.45;
            c.AutoHike = new AutoHikeParams { UpwindDeg = 6, ReachDeg = 3, Rate = 0.25, Min = 0 };
            var u = p.Rudder; u.X = -2.5; u.Z = 0; u.TipY = -0.95; u.ElevatorSpan = 0; u.ElevatorChord = 0.1; u.ElevatorRake = 0;
            var y = p.Hydro; y.WaveHump = 0.045; y.WaveHumpFr = 0.42; y.WaveHumpW = 0.12; y.WaveBase = 0.008; y.HullWetAreaPt = 0.36; y.RefDraft = 0.08; y.BuoyZeta = 0.5;
            y.PlatformCdA = 0.85; y.AutoEaseStartDeg = 10; y.YawRateMax = 0.6; y.TurnHeelGain = 0.5;
            y.Planing = new PlaningParams { LiftK = 1.9, FrStart = 0.40, FrFull = 0.70, XCP = 0.1, Cl0 = 0.06, ClPitch = 0.8, PitchMax = 0.14, PitchBias = 0.5, TrimEq = 0.06 };
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                Centre = true, X = 0.35, Main = new[] { ZY(P(0, 0.05), P(0, -1.36)) }, Chords = new[] { new[] { 0.30 } }, Kinds = new[] { new[] { S } },
                RudderX = -2.5, RudderZ = 0, RudderYTop = 0.15, RudderTipY = -0.95, RudderChord = 0.22, ElevSpan = 0, ElevChord = 0,
            });
            return p;
        }

        static BoatParams Skiff18()
        {
            var p = new BoatParams { Id = "skiff18", Name = "18ft Skiff", Short = "18ft", Sub = "Three-trapeze skiff", Mode = "displacement-planing" };
            p.Mass.Total = 430; p.Mass.Crew = 255; p.Mass.Ipitch = 1000; p.Mass.Iroll = 600;
            var h = p.Hull; h.Count = 1; h.Length = 5.49; h.HalfLength = 2.745; h.CentreZ = 0; h.BeamOverall = 1.86; h.Depth = 0.58; h.DeckY = 0.58; h.TramY = 0.62;
            h.RockerBow = 0.20; h.RockerStern = 0.02; h.WaterplaneStiffness = 40000; h.SpringPointsX = new[] { 1.7, 0.0, -1.9 };
            h.SpringPointsZ = new[] { -0.65, 0, 0.65 }; h.SpringWeightsZ = new[] { 0.16, 0.68, 0.16 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 20.0; r.JibArea = 9.3; r.MainCE = new V3(-0.9, 4.4, 0); r.JibCE = new V3(1.6, 3.2, 0); r.MastX = 0.30; r.MastBaseY = 0.60; r.MastTopY = 10.3; r.CeAftX = 0;
            var c = p.Crew; c.LeverTramp = 1.3; c.LeverHike = 2.0; c.LeverTrapeze = 2.9; c.XMin = -2.0; c.XMax = 0.5; c.CgBoatX = -0.4; c.CgBoatY = 0.55;
            c.AutoHike = new AutoHikeParams { UpwindDeg = 6, ReachDeg = 3, Rate = 0.25, Min = 0 };
            var u = p.Rudder; u.X = -3.4; u.Z = 0; u.TipY = -1.0; u.ElevatorSpan = 0; u.ElevatorChord = 0.1; u.ElevatorRake = 0;
            var y = p.Hydro; y.WaveHump = 0.045; y.WaveHumpFr = 0.42; y.WaveHumpW = 0.12; y.WaveBase = 0.008; y.HullWetAreaPt = 0.5; y.RefDraft = 0.09; y.BuoyZeta = 0.5;
            y.PlatformCdA = 1.25; y.AutoEaseStartDeg = 10; y.YawRateMax = 0.5; y.TurnHeelGain = 0.5;
            y.Planing = new PlaningParams { LiftK = 2.4, FrStart = 0.40, FrFull = 0.70, XCP = 0.1, Cl0 = 0.06, ClPitch = 0.8, PitchMax = 0.14, PitchBias = 0.5, TrimEq = 0.06 };
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                Centre = true, X = -0.25, Main = new[] { ZY(P(0, 0.05), P(0, -1.40)) }, Chords = new[] { new[] { 0.32 } }, Kinds = new[] { new[] { S } },
                RudderX = -3.4, RudderZ = 0, RudderYTop = 0.2, RudderTipY = -1.0, RudderChord = 0.24, ElevSpan = 0, ElevChord = 0,
            });
            return p;
        }

        static BoatParams JClass()
        {
            var p = new BoatParams { Id = "jclass", Name = "J-Class (Rainbow)", Short = "J", Sub = "40 m keelboat", Mode = "displacement" };
            p.Mass.Total = 170000; p.Mass.Crew = 2250; p.Mass.Ipitch = 1.5e7; p.Mass.Iroll = 4.7e6; p.Mass.Iyaw = 1.4e7;
            var h = p.Hull; h.Count = 1; h.Length = 27.4; h.HalfLength = 13.7; h.CentreZ = 0; h.BeamOverall = 6.4; h.Depth = 3.0; h.DeckY = 2.8; h.TramY = 2.9; h.GlbWaterlineY = 1.30;
            h.RockerBow = 1.3; h.RockerStern = 1.3; h.WaterplaneStiffness = 1.76e6; h.SpringPointsX = new[] { 7.0, 0.0, -7.5 };
            h.SpringPointsZ = new[] { -2.24, 0, 2.24 }; h.SpringWeightsZ = new[] { 0.13, 0.74, 0.13 };
            var r = p.Rig; r.Type = "soft"; r.MainArea = 590; r.JibArea = 330; r.MainCE = new V3(-4.4, 19.8, 0); r.JibCE = new V3(6.9, 17.2, 0); r.MastX = 2.4; r.MastBaseY = 2.8; r.MastTopY = 50.8; r.CeAftX = -2.5;
            var c = p.Crew; c.LeverTramp = 2.9; c.LeverHike = 2.9; c.LeverTrapeze = 2.9; c.XMin = -4.0; c.XMax = 4.0; c.CgBoatX = -0.8; c.CgBoatY = -0.6;
            var u = p.Rudder; u.X = -8.2; u.Z = 0; u.TipY = -3.3; u.ElevatorSpan = 0; u.ElevatorChord = 0.1; u.ElevatorRake = 0;
            var y = p.Hydro; y.WaveHump = 0.05; y.WaveHumpFr = 0.52; y.WaveHumpW = 0.14; y.WaveBase = 0.004; y.HullWetAreaPt = 20; y.RefDraft = 1.0; y.BuoyZeta = 0.5;
            y.PlatformCdA = 14; y.AutoEaseStartDeg = 22; y.AutoEaseDispDeg = 22; y.YawRateMax = 0.08; y.TurnHeelGain = 0.3;
            y.StrutSlope = 3.2; y.HullCf = 0.0025; y.Cd0 = 0.006;
            p.Foil = Foils.BuildClassFoil(new ClassFoilSpec
            {
                Centre = true, X = 0.5, Main = new[] { ZY(P(0, 0.0), P(0, -3.2)) }, Chords = new[] { new[] { 9.0 } }, Kinds = new[] { new[] { S } },
                RudderX = -8.2, RudderZ = 0, RudderYTop = 0.75, RudderTipY = -3.3, RudderChord = 1.6, ElevSpan = 0, ElevChord = 0,
            });
            return p;
        }
    }
}
