// SimTypes.cs — controls, state and diagnostics of FoilSim (physics.js ctl / st / out).
using System;
using System.Collections.Generic;

namespace FoilLab.Sim
{
    public enum YawMode { Dynamic, Classic }          // 'dynamic': yaw from forces and rudder | 'classic': heading slews to the TWA target
    public enum HelmMode { Twa, Rudder }              // 'twa': built-in helmsman | 'rudder': Controls.Rudder is the tiller
    public enum AutoEase { On, Late, Off }            // true | 'late' (Sim assist: last resort only) | false

    /// <summary>physics.js DEFAULTS + the optional keys the app sets (autoRake, jibHold, hullLatK).</summary>
    [Serializable]
    public sealed class SimControls
    {
        public double Tws = 15, Twa = 100, MainSheet = 78, JibSheet = 78, JibFurl = 1;
        public double CrewX = -0.8;
        public CrewMode CrewMode = CrewMode.Trapeze;
        public double Rake = 4.0;
        public FoilType Foil = FoilType.J;
        public YawMode Yaw = YawMode.Dynamic;
        public HelmMode Helm = HelmMode.Twa;
        public double Rudder = 0;                     // deg, + turns the bow toward port (ψ increasing)
        public AutoEase AutoEase = AutoEase.On;
        public double Gust = 0;                       // fraction of TWS a typical puff adds
        public double Shift = 0;                      // wind shift amplitude, deg (dynamic yaw only)
        public double WindSeed = 1;
        public bool AutoRake = false;                 // crew trims rake in flight (demo / course / app set it)
        public double? JibHold = null;                // deg past the wind the backed jib is held (null: Hydro.JibHoldDeg)
        public double? HullLatK = null;               // override of Hydro.HullLatK

        public SimControls Clone() => (SimControls)MemberwiseClone();

        public bool SameAs(SimControls o) =>
            o != null && Tws == o.Tws && Twa == o.Twa && MainSheet == o.MainSheet && JibSheet == o.JibSheet && JibFurl == o.JibFurl && CrewX == o.CrewX
            && CrewMode == o.CrewMode && Rake == o.Rake && Foil == o.Foil && Yaw == o.Yaw && Helm == o.Helm && Rudder == o.Rudder && AutoEase == o.AutoEase
            && Gust == o.Gust && Shift == o.Shift && WindSeed == o.WindSeed && AutoRake == o.AutoRake && JibHold == o.JibHold && HullLatK == o.HullLatK;
    }

    /// <summary>A partial control update (physics.js setControls({...})): only the non-null fields are applied.</summary>
    public sealed class ControlPatch
    {
        public double? Tws, Twa, MainSheet, JibSheet, JibFurl, CrewX, Rake, Rudder, Gust, Shift, WindSeed, JibHold, HullLatK;
        public CrewMode? CrewMode;
        public FoilType? Foil;
        public YawMode? Yaw;
        public HelmMode? Helm;
        public AutoEase? AutoEase;
        public bool? AutoRake;

        /// <summary>Every field of a full control set (createSim's initial controls, demo start).</summary>
        public static ControlPatch From(SimControls c) => new ControlPatch
        {
            Tws = c.Tws, Twa = c.Twa, MainSheet = c.MainSheet, JibSheet = c.JibSheet, JibFurl = c.JibFurl, CrewX = c.CrewX, Rake = c.Rake,
            Rudder = c.Rudder, Gust = c.Gust, Shift = c.Shift, WindSeed = c.WindSeed, JibHold = c.JibHold, HullLatK = c.HullLatK,
            CrewMode = c.CrewMode, Foil = c.Foil, Yaw = c.Yaw, Helm = c.Helm, AutoEase = c.AutoEase, AutoRake = c.AutoRake,
        };

        public void ApplyTo(SimControls c)
        {
            if (Tws.HasValue) c.Tws = Tws.Value; if (Twa.HasValue) c.Twa = Twa.Value;
            if (MainSheet.HasValue) c.MainSheet = MainSheet.Value; if (JibSheet.HasValue) c.JibSheet = JibSheet.Value;
            if (JibFurl.HasValue) c.JibFurl = JibFurl.Value; if (CrewX.HasValue) c.CrewX = CrewX.Value; if (Rake.HasValue) c.Rake = Rake.Value;
            if (Rudder.HasValue) c.Rudder = Rudder.Value; if (Gust.HasValue) c.Gust = Gust.Value; if (Shift.HasValue) c.Shift = Shift.Value;
            if (WindSeed.HasValue) c.WindSeed = WindSeed.Value; if (JibHold.HasValue) c.JibHold = JibHold.Value; if (HullLatK.HasValue) c.HullLatK = HullLatK.Value;
            if (CrewMode.HasValue) c.CrewMode = CrewMode.Value; if (Foil.HasValue) c.Foil = Foil.Value; if (Yaw.HasValue) c.Yaw = Yaw.Value;
            if (Helm.HasValue) c.Helm = Helm.Value; if (AutoEase.HasValue) c.AutoEase = AutoEase.Value; if (AutoRake.HasValue) c.AutoRake = AutoRake.Value;
        }
    }

    /// <summary>Optional start pose / speed for FoilSim.Reset (physics.js reset's px, pz, tackSide, u0).</summary>
    public sealed class ResetOptions
    {
        public ControlPatch Controls;
        public double? U0, Px, Pz;
        public int? TackSide;
    }

    public enum VentKind { None, Flat, Pierce }

    public sealed class VentState
    {
        public bool On; public double T, K, Alpha; public VentKind Kind;
    }

    public struct CrewPos { public double x, y, z, lever; }

    /// <summary>Integrator and controller state (physics.js st). Public so tools and tests can read or pose it.</summary>
    public sealed class SimState
    {
        public double T, U, W, Yc, Vy, Th, Q, Ph, P, R, Psi, PsiTarget, Px, Pz;
        public int TackSide = 1, TackCmd = 1, JibTack = 1;
        public double Ease, EaseI, Hike = 1;
        public CrewPos Crew;
        public V3 CgB;
        public bool Capsized;
        public double ReT; public bool WasWet, WasVent;
        public double RakeTrim, RakeUsed, Flap, FlapI, FlapRoll, Elev, CantUp, RollI;
        public double[] Cant;                 // null until the first reset (cgBoat reads it before reset clears it)
        public double TackT; public bool CantDisp;
        public double Delta, HelmI;           // rudder angle (rad), helmsman integral (rad)
        public double Accum;
        public WindField Wind; public double WindSeed = double.NaN; public double WindN, TwsNow, ShiftNow;
        public double RudX, RudK;
        public VentState[] Vent = { new VentState(), new VentState() }, VentRud = { new VentState(), new VentState() };
    }

    public struct Contact { public V3 Local; public double Depth; }
    public struct Piercing { public V3 Local; public FoilSegment Seg; }

    /// <summary>Last-step diagnostics for the UI and visuals (physics.js out).</summary>
    public sealed class SimOutput
    {
        public double T, Ride, U, W, Pitch, Roll, Heading, Px, Pz, SpeedKt, LeewayDeg;
        public double LiftVert, LiftMain, LiftRudder, PlaneLift, LiftPct, Buoy, WaveDrag, FoilDrag, Drive, SideF;
        public double? RideTarget;
        public readonly double[] LiftSide = new double[2], WetSide = new double[2], Cant = new double[2], VentK = new double[2];
        public readonly bool[] Ventilating = new bool[2], VentRudder = new bool[2];
        public double Aws, Awa, Tws, MainAngle, JibAngle, Ease, MainLuff, JibLuff, MainLoad, JibLoad, JibFurl;
        public Contact[] Contacts = Array.Empty<Contact>();
        public readonly List<Piercing> Piercings = new List<Piercing>(16);
        public double Flight, HullDepthMax;
        public double CrewX, CrewY, CrewLever; public int CrewSide; public CrewMode CrewMode;
        public double WindKt, WindShiftDeg, Puff, RudderDeg, YawRate, TwaTrue, Myaw;
        public bool Capsized;
        public FoilType Foil; public string BoatClass;
        public double Flap, CantUp, Fr, Rake; public bool AutoRake;
    }

    /// <summary>A force segment of a foil at runtime (physics.js buildSegs entries): template + side, normal and cant pose.</summary>
    public sealed class FoilSegment
    {
        public V3 A, B, N, Span, A0, B0, N0;
        public double Chord, LenFull, RollSgn;
        public FoilKind Kind;
        public bool IsWing, Flat, Rudder, Elevator, Flap;
        public int Side;   // 0 port, 1 starboard
    }
}
