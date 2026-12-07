// BoatParams.cs — the structural constants of one boat (constants.js MASS / HULL / RIG / CREW / RUDDER and physics.js HYDRO).
// Frame: boat-local, three.js style: +x bow, +y up, +z starboard; metres, kg, s, rad. Origin = keel line, midships, centreline.
// A BoatParams instance is always complete: BoatClasses builds the Hobie values and applies a class's overrides on top,
// exactly as physics.setBoatClass does with its snapshot of the Hobie keys.
using System;

namespace FoilLab.Sim
{
    public enum CrewMode { Tramp, Hike, Trapeze }

    [Serializable]
    public sealed class MassParams
    {
        public double Total = 395 * SimMath.LB;   // 179.2 kg, boat + crew
        public double Crew = 68;
        public double Ipitch = 330;                // kg·m² about the CG
        public double Iroll = 200;                 // boat alone; the sim adds the crew's share
        public double? Iyaw = null;                // null: Ipitch + Iroll
        public double Boat => Total - Crew;
        public double YawInertia => Iyaw ?? Ipitch + Iroll;
    }

    [Serializable]
    public sealed class HullParams
    {
        public int Count = 2;
        public double Length = 4.27, HalfLength = 2.135;
        public double CentreZ = 0.92;              // hull centrelines at z = ±CentreZ
        public double BeamOverall = 2.34;
        public double Depth = 0.44, DeckY = 0.44, TramY = 0.58;
        public double? GlbWaterlineY = null;       // glb placement override (presentation only)
        public double RockerBow = 0.30, RockerStern = 0.16;
        public double SheerBow = 0.76, SheerStern = 0.57;
        public double MaxHalfWidth = 0.19, OutboardK = 1.15, InboardK = 0.62;
        public double[] CrossbarX = { 0.55, -1.55 };
        public double WaterplaneStiffness = 17658; // N/m, all hulls
        public double[] SpringPointsX = { 1.5, 0.0, -1.5 };
        public double[] SpringPointsZ = null;      // monohulls: lateral buoyancy points (null: the two hull centrelines)
        public double[] SpringWeightsZ = null;     // share of the stiffness per lateral point (null: equal)
    }

    [Serializable]
    public sealed class SailPolar
    {
        public double ClMax = 1.30, AlphaPeak = 0.35, Cd0 = 0.05, KInduced = 0.075, LuffAlpha = 0.10;
        public static SailPolar Soft() => new SailPolar();
    }

    public enum SailTrim { Sheet, Awa }

    [Serializable]
    public sealed class RigParams
    {
        public string Type = null;                 // 'soft' | 'wing' | 'double-wing' (presentation)
        public SailTrim Trim = SailTrim.Sheet;     // Awa: the trimmers hold an angle of attack (foiling classes)
        public SailPolar Polar = null;             // null: soft Dacron
        public double? CdK = null;                 // sail drag factor (null: 1)
        public double? DepowerDeg = null;          // wing depower range (null: 35)
        public double MastX = 0.55, MastBaseY = 0.58, MastTopY = 7.36, HoundsY = 5.88;
        public double MainArea = 112 * SimMath.FT2;   // 10.41 m²
        public double JibArea = 34.44 * SimMath.FT2;  // 3.20 m²
        public V3 MainCE = new V3(-0.15, 3.18, 0);
        public V3 JibCE = new V3(1.15, 2.55, 0);
        public double CeAftX = 0.25;               // helm balance (dynamic yaw only)
    }

    [Serializable]
    public sealed class AutoHikeParams
    {
        public double UpwindDeg, ReachDeg, Rate, Min;
    }

    [Serializable]
    public sealed class CrewParams
    {
        public double LeverTramp = 0.6, LeverHike = 1.4, LeverTrapeze = 2.2;
        public double XMin = -1.3, XMax = 0.4;     // fore/aft slider range on the tramp
        public double CgBoatX = -0.10, CgBoatY = 0.60;
        public AutoHikeParams AutoHike = null;     // dinghy assist (the sailor hikes only as far as needed)
        public double Lever(CrewMode m) => m == CrewMode.Tramp ? LeverTramp : m == CrewMode.Hike ? LeverHike : LeverTrapeze;
    }

    [Serializable]
    public sealed class RudderParams
    {
        public double X = -2.195, Z = 0.92, TipY = -0.85;
        public double ElevatorSpan = 0.54, ElevatorChord = 0.095;
        public double ElevatorRake = -0.5 * Math.PI / 180;
    }

    [Serializable]
    public sealed class PlaningParams
    {
        public double LiftK, FrStart, FrFull, XCP, Cl0, ClPitch, PitchMax;
        public double? PitchBias, TrimEq;          // null: 0 / 0.07
    }

    [Serializable]
    public sealed class HydroParams
    {
        public double WingSlope = 4.6, WingCL0 = 0.18, StrutSlope = 3.6, StallDeg = 13, Cd0 = 0.012, KInduced = 0.07;
        public double VentEnterDepth = 0.25, VentExitDepth = 0.60, VentExitTime = 0.40, VentLiftFactor = 0.12, PierceVentAlphaDeg = 10;
        public double HullCf = 0.0065, HullWetAreaPt = 0.55;
        public double WaveHump = 0.02, WaveHumpFr = 0.64, WaveHumpW = 0.16, WaveBase = 0.0;
        public double OrbitalBlend = 0.42, ReentryHeaveDamp = 2.5, ReentryPitchDamp = 3.0, ReentryTime = 0.4;
        public double BuoyFrK = 0.7, BuoyDamp = 330;
        public double? BuoyZeta = null;            // per-class derived heave damping (null: keep BuoyDamp)
        public double PlatformCdA = 1.1, RefDraft = 0.10;
        public double YawRateMax = 0.35, TurnHeelGain = 0;
        public PlaningParams Planing = null;
        public double AutoEaseStartDeg = 8.5;
        public double? AutoEaseDispDeg = null;     // easer start while hull-down (null: AutoEaseStartDeg)
        public double TwistCE = 0.3, EaseRateK = 1.5;
        public double HullClrFwd = 0.8, HullLatK = 0.2, HullGripRefU = 4.0, HullGripMin = 0.25;
        public double RudderMaxDeg = 30, RudderRateDeg = 120, RudderRateKt = 12, RudderStallCd = 1.8;
        public double HelmKpsi = 1.5, HelmWc = 3.0, HelmWi = 1.2;
        public double EaseLateDeg = 6, EaseLateGain = 0.5;
        public double HelmFF = 2.0, HelmKd = 4.0, HelmIMaxDeg = 8;
        public double JibHoldDeg = 25, ReverseCd = 0.12, VentOnTau = 0.12, VentOffTau = 0.35;
    }

    /// <summary>physics.js RAKE_FLY: the passive foilers' flight-rake schedule (crew takes rake off once flying).</summary>
    [Serializable]
    public sealed class RakeFlyParams
    {
        public double Min = 0.8, FromKt = 10.5, SpanKt = 4.5, Tau = 1.5, RideT = 0.42, KI = 3.0;
        public double? KD = 6;   // deg per m/s of heave
        public static readonly RakeFlyParams Default = new RakeFlyParams();
    }

    [Serializable]
    public sealed class BoatParams
    {
        public string Id = "hobie", Name = "Hobie 14 Turbo", Short = "Hobie", Sub = "Foiling cat", Mode = null;
        public MassParams Mass = new MassParams();
        public HullParams Hull = new HullParams();
        public RigParams Rig = new RigParams();
        public CrewParams Crew = new CrewParams();
        public RudderParams Rudder = new RudderParams();
        public HydroParams Hydro = new HydroParams();
        /// <summary>Class appendages (null: the Hobie and its J/Z/T/N foil choice).</summary>
        public ClassFoil Foil = null;
    }
}
