// CourseAutopilot.cs — course.js (createCourse) for Unity, line for line: the shoreline loop off Lake Coeur d'Alene's
// north shore (beam reach east from the NIC beach toward the Resort, a touch-down gybe short of the boardwalk, back west,
// gybe off the NIC spit, forever), the one-off gybe (G), Auto taking over where the boat is, the Manual shore keeper
// (heads up, or gybes away, before the shore and the docks) and its hand-back, capsize and grounding recovery.
// Plain C#: it reads the sim through ICourseSim (FoilSim in the game, a replay in the tests) and commands only the
// sim's controls (twa, sheets, crew mode, autoRake), setTackSide and reset, as the web does. World frame: web metres.
// Shore distance / water from the terrain (TerrainQueries), points and obstacles from landmarks.js (Data/Baked/course.json).
using System;
using System.Collections.Generic;
using FoilLab.Sim;

namespace FoilLab
{
    public interface ICourseSim
    {
        SimState St { get; }
        SimControls Ctl { get; }
        void SetControls(ControlPatch c);
        void SetTackSide(int side);
        void Reset(ResetOptions o);
    }

    /// <summary>What course.update reads of sim.out.</summary>
    public struct CourseOut
    {
        public double Px, Pz, Heading, Roll, Flight, SpeedKt, SideF; public bool Capsized;
        public static CourseOut From(SimOutput o) => new CourseOut { Px = o.Px, Pz = o.Pz, Heading = o.Heading, Roll = o.Roll, Flight = o.Flight, SpeedKt = o.SpeedKt, SideF = o.SideF, Capsized = o.Capsized };
    }

    [Serializable] public sealed class CoursePoint { public double x, z, r; }

    /// <summary>course.js COURSE.</summary>
    [Serializable]
    public sealed class CourseConfig
    {
        public double offset = 90, startOffset = 85, offsetPreGybe = 120, preGybeRun = 160, lookahead = 70, probeAhead = 40, probeDock = 90;
        public double upMax = 24, downMax = 14, legTwaRate = 6, bearAwayRate = 15, carveRate = 12, flipHold = 0.5, turnRamp = 1.0, sheetRate = 28;
        public double towerStandoff = 25, eastStandoff = 200, gybeClear = 25, obstacleClear = 40, boundsMargin = 40, boundsOvershoot = 70, nicStandoff = 50;
        public bool depower = true; public double depowerLead = 45, depowerSheet = 15, depowerRate = 14, depowerMax = 7, landFlight = 0.3, landHold = 0.6;
        public double flyGuard = 0.6, earlyFlipTwa = 150, earlyFlipHeel = 10, gybeShoreMin = 50, shoreProbe = 20, rescueCapAdd = 20, rescueSheet = 25, rescueSheetRate = 50;
        public double flyBackTwa = 105, flyHoldTwa = 128, flyGuardKt = 11, carveHeelMax = 16, rescueHeel = 6, rescueTwa = 135, rescueRate = 20, entryTwaMin = 95;
        public double heelReach = 4, heelSquare = -1, squareMax = 4, crewKHeelSquare = 0.25, crewArm = 4.4, crewKHeel = 0.08, crewKRate = 0.04, crewHyst = 0.12, crewDwell = 0.4;
        public double gybeSheetMin = 0; public bool keepOff = true; public double keepNear = 30, keepProbe = 110, keepHeadUpAt = 170, keepGybeAt = 170, keepClear = 15, keepMinTwa = 50, keepRate = 14;
        public bool handBack = true; public double handBackAt = 60, handBackNear = 22, handBackLock = 4, groundGuard = 8;
    }

    public sealed class CourseAutopilot
    {
        const double D2R = Math.PI / 180, R2D = 180 / Math.PI;
        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
        static double Lerp(double a, double b, double t) => a + (b - a) * t;
        static double Approach(double v, double target, double maxStep) => v + Clamp(target - v, -maxStep, maxStep);
        static double WrapPi(double a) => Math.Atan2(Math.Sin(a), Math.Cos(a));

        static readonly double[][] TRIM = { new[] { 60.0, 86, 86 }, new[] { 75.0, 84, 84 }, new[] { 90.0, 80, 80 }, new[] { 105.0, 74, 74 }, new[] { 120.0, 64, 62 }, new[] { 140.0, 50, 46 }, new[] { 160.0, 38, 34 }, new[] { 180.0, 28, 24 } };
        /// <summary>course.js trimFor: sheets for a true wind angle.</summary>
        public static void TrimFor(double twa, out double main, out double jib)
        {
            double a = Clamp(twa, TRIM[0][0], 180);
            for (int i = 1; i < TRIM.Length; i++)
                if (a <= TRIM[i][0]) { var p = TRIM[i - 1]; var q = TRIM[i]; double t = (a - p[0]) / (q[0] - p[0]); main = Lerp(p[1], q[1], t); jib = Lerp(p[2], q[2], t); return; }
            main = TRIM[TRIM.Length - 1][1]; jib = TRIM[TRIM.Length - 1][2];
        }

        public sealed class Marks { public double xW, xE, zW, zE; public CoursePoint nic = new CoursePoint(), tower = new CoursePoint(); }
        public sealed class Bounds { public double ax, az, bx, bz, r; }
        sealed class Gybe
        {
            public double t0; public string stage, end; public int side; public double entryTwa, landed, rate, flipT, squareT, sheetCap, minKt = double.PositiveInfinity, overtrim;
            public int rescues, shoreCommits, earlyFlips; public bool offFoils, keeper;
        }
        sealed class Keep { public double target, sent, t0; }

        readonly ICourseSim _sim;
        public readonly CourseConfig Cfg;
        Func<double, double, double> _dist;
        Func<double, double, bool> _isWater;
        Dictionary<string, CoursePoint> _points;
        List<CoursePoint> _obstacles;

        public bool Enabled;
        public string Phase = "idle";
        public string GybeStage;     // 'depower' | 'bear-away' | 'square' | 'flip' | 'carve' while Phase == "gybe"
        public string GybeEnd;
        public readonly Marks Mk = new Marks();
        public readonly Bounds Bd = new Bounds();
        public string KeeperMode; public int KeeperCount, HandBackCount;
        public Func<bool> CanTakeOver;      // app.js: !demo && helm === 'manual'
        public Action OnTakeover;           // app.js takeOverAtShore
        public Action<string> OnPhase;
        public bool Keeping => _k != null || (_manualGybe && _g != null && _g.keeper);

        public CourseAutopilot(ICourseSim sim, Func<double, double, double> distanceToShore, Func<double, double, bool> isWater,
            Dictionary<string, CoursePoint> points, List<CoursePoint> obstacles, CourseConfig cfg = null)
        {
            _sim = sim; Cfg = cfg ?? new CourseConfig();
            _dist = distanceToShore; _isWater = isWater;
            _points = points ?? new Dictionary<string, CoursePoint>(); _obstacles = obstacles ?? new List<CoursePoint>();
            ComputeMarks();
        }

        // ---- geometry ----
        double ObstacleClear(double x, double z)
        {
            double d = double.PositiveInfinity;
            foreach (var ob in _obstacles) if (ob != null && !double.IsNaN(ob.x)) d = Math.Min(d, Math.Sqrt((x - ob.x) * (x - ob.x) + (z - ob.z) * (z - ob.z)) - ob.r);
            return d;
        }
        public double Clearance(double x, double z) => Math.Min(_dist(x, z), ObstacleClear(x, z));
        double HelmDist(double x, double z, double off) => Math.Min(_dist(x, z), ObstacleClear(x, z) + off - Cfg.obstacleClear);

        double ShoreZ(double x)
        {
            double z = 600, prev = _dist(x, z);
            for (; z > -1500; z -= 2)
            {
                double d = _dist(x, z);
                if (d <= 0) { double den = prev - d; return z + 2 * (0 - d) / (den != 0 ? den : 1); }
                prev = d;
            }
            return -1500;
        }
        public double CorridorZ(double x, double? offOpt = null)
        {
            double off = offOpt ?? Cfg.offset;
            double z0 = ShoreZ(x);
            for (double z = z0; z < z0 + 800; z += 2) if (_dist(x, z) >= off && ObstacleClear(x, z) >= Cfg.obstacleClear) return z;
            return z0 + off;
        }
        bool GybeFits(double x, int dir)
        {
            double zc = CorridorZ(x, Cfg.offsetPreGybe);
            for (double u = -Cfg.depowerLead - 10; u <= 15; u += 5)
                for (double v = -45; v <= 10; v += 5) if (Clearance(x + dir * u, zc + v) < Cfg.gybeClear) return false;
            return true;
        }
        CoursePoint Pt(string k) => _points.TryGetValue(k, out var p) ? p : null;
        void ComputeMarks()
        {
            var nic = Pt("nicBeach") ?? new CoursePoint { x = 286, z = -253 };
            var tower = Pt("resortTower") ?? new CoursePoint { x = 1023, z = -178 };
            double xW = nic.x - Cfg.nicStandoff;
            for (int i = 0; i < 40 && !GybeFits(xW, -1); i++) xW += 10;
            var bw = Pt("boardwalkStart") ?? Pt("boardwalk");
            double xCap = Math.Min(tower.x - Cfg.towerStandoff, bw != null && !double.IsNaN(bw.x) ? bw.x - Cfg.eastStandoff : tower.x - Cfg.eastStandoff + 10);
            double xE = xW + 300;
            for (double x = xCap; x >= xW + 300; x -= 5) if (GybeFits(x, 1)) { xE = x; break; }
            Mk.xW = xW; Mk.xE = xE; Mk.nic = new CoursePoint { x = nic.x, z = nic.z }; Mk.tower = new CoursePoint { x = tower.x, z = tower.z };
            Mk.zW = CorridorZ(xW, Cfg.offsetPreGybe); Mk.zE = CorridorZ(xE, Cfg.offsetPreGybe);
            double zMin = double.PositiveInfinity, zMax = double.NegativeInfinity;
            for (double x = xW - Cfg.boundsOvershoot; x <= xE + Cfg.boundsOvershoot; x += 10)
            {
                double zs = ShoreZ(x), zcc = CorridorZ(x, Cfg.offsetPreGybe);
                zMin = Math.Min(zMin, Math.Max(zs, zcc - 90)); zMax = Math.Max(zMax, zcc + 30);
            }
            double zc = (zMin + zMax) / 2, r = (zMax - zMin) / 2 + Cfg.boundsMargin;
            Bd.ax = xW - Cfg.boundsOvershoot - Cfg.boundsMargin + r; Bd.az = zc; Bd.bx = xE + Cfg.boundsOvershoot + Cfg.boundsMargin - r; Bd.bz = zc; Bd.r = r;
            if (Bd.bx < Bd.ax) Bd.bx = Bd.ax;
        }
        public void SetShore(Func<double, double, double> dist, Func<double, double, bool> isWater, Dictionary<string, CoursePoint> points, List<CoursePoint> obstacles)
        {
            if (dist != null) _dist = dist; if (isWater != null) _isWater = isWater; if (points != null) _points = points; if (obstacles != null) _obstacles = obstacles;
            ComputeMarks();
        }

        // ---- control output ----
        double _cmdTwa = 90, _cmdMain = 80, _cmdJib = 80; CrewMode _cmdCrew = CrewMode.Trapeze;
        double _legTwa = 90;
        void Send(bool changedMode)
        {
            var c = new ControlPatch { Twa = _cmdTwa, MainSheet = _cmdMain, JibSheet = _cmdJib };
            if (changedMode) c.CrewMode = _cmdCrew;
            if (Enabled && !_sim.Ctl.AutoRake) c.AutoRake = true;
            _sim.SetControls(c);
        }
        void SetPhase(string p) { Phase = p; OnPhase?.Invoke(p); }

        // ---- state ----
        Gybe _g;
        double _legStartT, _capT; bool _manualGybe;
        Keep _k;
        bool _rejoin;

        public void Start()
        {
            ComputeMarks(); _rejoin = false;
            double px = Mk.xW + 40, pz = CorridorZ(px, Cfg.startOffset);
            TrimFor(90, out double m, out double j);
            _cmdTwa = 90; _cmdMain = m; _cmdJib = j; _cmdCrew = CrewMode.Trapeze;
            _legTwa = 90;
            _sim.Reset(new ResetOptions { Controls = new ControlPatch { Twa = 90, MainSheet = _cmdMain, JibSheet = _cmdJib, CrewMode = CrewMode.Trapeze, AutoRake = true }, U0 = 3, Px = px, Pz = pz, TackSide = 1 });
            Enabled = true; _manualGybe = false; _g = null; GybeStage = null; GybeEnd = null;
            _legStartT = _sim.St.T;
            Send(true);
            SetPhase("reach-east");
        }
        public void Stop()
        {
            Enabled = false; _manualGybe = false; _k = null; KeeperMode = null;
            if (_g != null && _cmdCrew != CrewMode.Trapeze) { _cmdCrew = CrewMode.Trapeze; _sim.SetControls(new ControlPatch { CrewMode = CrewMode.Trapeze }); }
            _g = null; GybeStage = null; GybeEnd = null;
            SetPhase("idle");
        }
        public void TakeOver(CourseOut o)
        {
            if (!(Mk.xE > Mk.xW)) ComputeMarks();
            _k = null; KeeperMode = null; _manualGybe = false;
            int side = _sim.St.TackSide, dir = side > 0 ? 1 : -1;
            _cmdTwa = _sim.Ctl.Twa; _cmdMain = _sim.Ctl.MainSheet; _cmdJib = _sim.Ctl.JibSheet; _cmdCrew = _sim.Ctl.CrewMode;
            _legTwa = _cmdTwa; _legStartT = _sim.St.T;
            Enabled = true;
            bool clearUp = false;
            for (double t = Math.Floor(_cmdTwa + 0.5) - 5; t >= Cfg.keepMinTwa; t -= 5) if (PathClear(o.Px, o.Pz, PsiOf(t, side), Cfg.keepProbe) == 0) { clearUp = true; break; }
            bool pastMark = (dir > 0 && o.Px >= Mk.xE - 30) || (dir < 0 && o.Px <= Mk.xW + 30);
            _rejoin = _g == null && clearUp && (!pastMark || Clearance(o.Px, o.Pz) < Cfg.offset - 15);
            if (_rejoin) SetPhase(dir > 0 ? "reach-east" : "reach-west");
            else if (_g == null) BeginGybe(side > 0 ? "east" : "west");
            else SetPhase("gybe");
        }
        public bool GybeNow()
        {
            if (_g != null) return false;
            _k = null; KeeperMode = null;
            if (!Enabled) { _manualGybe = true; _cmdTwa = _sim.Ctl.Twa; _cmdMain = _sim.Ctl.MainSheet; _cmdJib = _sim.Ctl.JibSheet; _cmdCrew = _sim.Ctl.CrewMode; }
            BeginGybe(_sim.St.TackSide > 0 ? "east" : "west");
            return true;
        }

        // ---- leg helm: pure pursuit on the shore-distance corridor ----
        double LegCommand(CourseOut o, int dir)
        {
            double toMark = dir > 0 ? Mk.xE - o.Px : o.Px - Mk.xW;
            double off = Lerp(Cfg.offset, Cfg.offsetPreGybe, Clamp(1 - toMark / Cfg.preGybeRun, 0, 1));
            double dHere = HelmDist(o.Px, o.Pz, off), dAhead = HelmDist(o.Px + dir * Cfg.probeAhead, o.Pz, off);
            double dDock = Cfg.probeDock > 0 ? ObstacleClear(o.Px + dir * Cfg.probeDock, o.Pz) + off - Cfg.obstacleClear : double.PositiveInfinity;
            double d = 0.5 * (dHere + Math.Min(Math.Min(dAhead, dDock), dHere + 30));
            double e = d - off;
            double delta = Math.Atan2(e, Cfg.lookahead) * R2D;
            delta = Clamp(delta, -Cfg.upMax, Cfg.downMax);
            if (dHere < 40 || !_isWater(o.Px + dir * 50, o.Pz) || Clearance(o.Px + dir * 50, o.Pz) < 25) delta = -Cfg.upMax - 6;
            return 90 + delta;
        }

        void BeginGybe(string end)
        {
            _g = new Gybe { t0 = _sim.St.T, stage = Cfg.depower ? "depower" : "bear-away", end = end, side = _sim.St.TackSide, entryTwa = _cmdTwa, sheetCap = _cmdMain };
            GybeStage = _g.stage; GybeEnd = end;
            if (Enabled) SetPhase("gybe");
        }

        // crew placement by feel: tramp / hike / trapeze with hysteresis and a dwell
        static readonly CrewMode[] CREW_STEPS = { CrewMode.Tramp, CrewMode.Hike, CrewMode.Trapeze };
        double _crewDwell;
        static readonly double[] LEVERS = { 0.6, 1.4, 2.2 };   // constants.js CREW.lever (course.js uses these for every class)
        const double CrewW = 68 * 9.81;                          // constants.js MASS.crew × g
        bool CrewByFeel(double dt, CourseOut o, double target, double? kHeelOpt = null)
        {
            double kHeel = kHeelOpt ?? Cfg.crewKHeel;
            int side = _sim.St.TackSide;
            double heelLee = -o.Roll * side * R2D, rateLee = -_sim.St.P * side * R2D;
            double want = Math.Max(0, o.SideF) * Cfg.crewArm / CrewW + kHeel * (heelLee - target) + Cfg.crewKRate * rateLee;
            _crewDwell += dt;
            int k = Math.Max(0, Array.IndexOf(CREW_STEPS, _cmdCrew));
            if (_crewDwell > Cfg.crewDwell)
            {
                if (k < 2 && want > (LEVERS[k] + LEVERS[k + 1]) / 2 + Cfg.crewHyst) { k++; _crewDwell = 0; }
                else if (k > 0 && want < (LEVERS[k - 1] + LEVERS[k]) / 2 - Cfg.crewHyst) { k--; _crewDwell = 0; }
            }
            if (CREW_STEPS[k] != _cmdCrew) { _cmdCrew = CREW_STEPS[k]; return true; }
            return false;
        }
        double WindwardRoll(CourseOut o) { int side = _sim.St.TackSide; return o.Roll * side * R2D + 0.4 * _sim.St.P * side * R2D; }
        double ShoreAhead(CourseOut o)
        {
            double a = Cfg.shoreProbe, x = o.Px + Math.Cos(o.Heading) * a, z = o.Pz - Math.Sin(o.Heading) * a;
            return Math.Min(Clearance(o.Px, o.Pz), Clearance(x, z));
        }
        bool DoFlip()
        {
            _sim.SetTackSide(-_g.side);
            _g.stage = "flip"; _g.flipT = _sim.St.T; GybeStage = "flip"; _crewDwell = 0;
            if (_cmdCrew != CrewMode.Tramp) { _cmdCrew = CrewMode.Tramp; return true; }
            return false;
        }

        bool GybeStep(double dt, CourseOut o)
        {
            bool modeChanged = false;
            var g = _g;
            g.minKt = Math.Min(g.minKt, o.SpeedKt);
            if (o.Flight < 0.5) g.offFoils = true;
            double heelLee = -o.Roll * _sim.St.TackSide * R2D;
            if (g.stage == "depower")
            {
                g.sheetCap = Math.Max(Cfg.depowerSheet, g.sheetCap - Cfg.depowerRate * dt);
                modeChanged = CrewByFeel(dt, o, Cfg.heelReach);
                g.landed = o.Flight < Cfg.landFlight ? g.landed + dt : 0;
                if (g.landed > Cfg.landHold || _sim.St.T - g.t0 > Cfg.depowerMax)
                {
                    g.stage = "bear-away"; GybeStage = "bear-away"; g.rate = 0;
                    g.sheetCap = Math.Min(g.sheetCap, Cfg.depowerSheet);
                }
            }
            else if (g.stage == "bear-away")
            {
                g.rate = Math.Min(Cfg.bearAwayRate, g.rate + Cfg.bearAwayRate * dt / Cfg.turnRamp);
                bool flying = Cfg.depower && o.Flight > Cfg.flyGuard && o.SpeedKt > Cfg.flyGuardKt && _sim.St.T - g.t0 < Cfg.depowerMax + 6;
                bool nearShore = ShoreAhead(o) < Cfg.gybeShoreMin;
                if (nearShore)
                {
                    g.rate = Cfg.rescueRate; _cmdTwa = Math.Min(180, _cmdTwa + g.rate * dt); g.shoreCommits++;
                    g.sheetCap = Math.Max(Cfg.depowerSheet - 10, g.sheetCap - Cfg.depowerRate * dt);
                }
                else if (WindwardRoll(o) > Cfg.rescueHeel && _cmdTwa >= Cfg.rescueTwa)
                {
                    g.rate = Cfg.rescueRate; _cmdTwa = Math.Min(180, _cmdTwa + g.rate * dt); g.rescues++;
                }
                else if (WindwardRoll(o) > Cfg.rescueHeel)
                {
                    g.rate = 0; _cmdTwa = Math.Max(Cfg.entryTwaMin, _cmdTwa - Cfg.carveRate * dt);
                    g.sheetCap = Math.Min(Cfg.depowerSheet + Cfg.rescueCapAdd, g.sheetCap + Cfg.sheetRate * dt); g.rescues++;
                }
                else if (flying && _cmdTwa >= Cfg.flyHoldTwa)
                {
                    g.rate = 0; _cmdTwa = Math.Max(Cfg.flyBackTwa, _cmdTwa - Cfg.carveRate * dt);
                    g.sheetCap = Math.Max(Cfg.depowerSheet - 10, g.sheetCap - Cfg.depowerRate * dt);
                }
                else _cmdTwa = Math.Min(180, _cmdTwa + g.rate * dt);
                double target = Lerp(Cfg.heelReach, Cfg.heelSquare, Clamp((_cmdTwa - 100) / 75, 0, 1));
                modeChanged = CrewByFeel(dt, o, target);
                if (_cmdTwa >= Cfg.earlyFlipTwa && WindwardRoll(o) > Cfg.earlyFlipHeel)
                {
                    _cmdTwa = 180; modeChanged = DoFlip() || modeChanged; g.earlyFlips++;
                }
                else if (_cmdTwa >= 180) { g.stage = "square"; g.squareT = _sim.St.T; GybeStage = "square"; }
            }
            else if (g.stage == "square")
            {
                _cmdTwa = 180;
                modeChanged = CrewByFeel(dt, o, Cfg.heelSquare, Cfg.crewKHeelSquare);
                if (heelLee <= Cfg.heelSquare + 1.5 || _sim.St.T - g.squareT > Cfg.squareMax) modeChanged = DoFlip() || modeChanged;
            }
            else if (g.stage == "flip")
            {
                _cmdTwa = 180;
                if (_sim.St.T - g.flipT >= Cfg.flipHold) { g.stage = "carve"; g.rate = 0; GybeStage = "carve"; }
            }
            else if (g.stage == "carve")
            {
                int dir = g.side > 0 ? -1 : 1;
                double exitTwa = Enabled ? Clamp(LegCommand(o, dir), 72, 100) : Clamp(g.entryTwa, 80, 110);
                g.rate = Math.Min(Cfg.carveRate, g.rate + Cfg.carveRate * dt / Cfg.turnRamp);
                g.overtrim = 0;
                if (WindwardRoll(o) > Cfg.rescueHeel) { g.rate = Cfg.rescueRate; g.rescues++; g.sheetCap = 100; g.overtrim = Cfg.rescueSheet; }
                if (ShoreAhead(o) < Cfg.gybeShoreMin) g.rate = Cfg.rescueRate;
                _cmdTwa = Math.Max(exitTwa, _cmdTwa - g.rate * dt);
                if (heelLee > Cfg.carveHeelMax && g.overtrim == 0) g.sheetCap = Math.Max(Cfg.depowerSheet + Cfg.rescueCapAdd, g.sheetCap - Cfg.rescueSheetRate * dt);
                else g.sheetCap = Math.Min(100, g.sheetCap + Cfg.sheetRate * dt);
                modeChanged = CrewByFeel(dt, o, Cfg.heelReach);
                if (_cmdTwa <= exitTwa + 0.5)
                {
                    _g = null; GybeStage = null; GybeEnd = null;
                    _legTwa = _cmdTwa; _legStartT = _sim.St.T;
                    if (_manualGybe) { _manualGybe = false; KeeperMode = null; return modeChanged; }
                    SetPhase(dir > 0 ? "reach-east" : "reach-west");
                }
            }
            return modeChanged;
        }

        /// <summary>course.update: once per physics step, after the step, with that step's dt.</summary>
        public void Update(double dt, CourseOut o)
        {
            if (!(dt > 0)) return;
            if (!Enabled && !_manualGybe) { if (Cfg.keepOff) Keeper(dt, o); return; }
            if (o.Capsized)
            {
                if (Phase != "capsized") { SetPhase("capsized"); _capT = 0; _g = null; _manualGybe = false; GybeStage = null; GybeEnd = null; }
                _capT += dt;
                if (_capT > 3 && Enabled) RecoverHere(o);
                return;
            }
            if (Enabled && Cfg.groundGuard > 0 && Clearance(o.Px, o.Pz) < Cfg.groundGuard)
            {
                _g = null; GybeStage = null; GybeEnd = null;
                RecoverHere(o);
                return;
            }
            bool modeChanged = false;
            if (_g != null) modeChanged = GybeStep(dt, o);
            else if (Enabled)
            {
                int dir = Phase == "reach-west" ? -1 : 1;
                double lead = Cfg.depower ? Cfg.depowerLead : 0;
                if (_rejoin && Clearance(o.Px, o.Pz) > Cfg.offset - 15) _rejoin = false;
                if (!_rejoin && ((dir > 0 && o.Px >= Mk.xE - lead) || (dir < 0 && o.Px <= Mk.xW + lead)))
                {
                    BeginGybe(dir > 0 ? "east" : "west");
                    modeChanged = GybeStep(dt, o);
                }
                else
                {
                    double want = LegCommand(o, dir);
                    _legTwa = Approach(_legTwa, want, Cfg.legTwaRate * dt);
                    _cmdTwa = _legTwa;
                    if (_cmdCrew != CrewMode.Trapeze) { _cmdCrew = CrewMode.Trapeze; modeChanged = true; }
                }
            }
            TrimFor(_cmdTwa, out double tm, out double tj);
            if (_g != null)
            {
                double ot = _g.overtrim;
                tm = Math.Min(Math.Min(Math.Max(tm + ot, Cfg.gybeSheetMin), _g.sheetCap), 100);
                tj = Math.Min(Math.Min(Math.Max(tj + ot, Cfg.gybeSheetMin), _g.sheetCap), 100);
            }
            double sr = (_g != null && _g.overtrim != 0 ? Cfg.rescueSheetRate : Cfg.sheetRate) * dt;
            _cmdMain = Approach(_cmdMain, tm, sr);
            _cmdJib = Approach(_cmdJib, tj, sr);
            Send(modeChanged);
        }

        // ---- Manual shore keeper ----
        static double PsiOf(double twa, int side) => side < 0 ? Math.PI - (twa - 90) * D2R : (twa - 90) * D2R;
        double PathClear(double x, double z, double psi, double len)
        {
            double cx = Math.Cos(psi), cz = -Math.Sin(psi);
            for (double s = 10; s <= len; s += 10) if (Clearance(x + cx * s, z + cz * s) < Cfg.keepClear) return s;
            return 0;
        }
        void ShoreGrad(double x, double z, out double gxo, out double gzo)
        {
            const double h = 4;
            double gx = Clearance(x + h, z) - Clearance(x - h, z), gz = Clearance(x, z + h) - Clearance(x, z - h), l = Math.Sqrt(gx * gx + gz * gz);
            if (l > 1e-6) { gxo = gx / l; gzo = gz / l; } else { gxo = 0; gzo = 1; }
        }
        void Keeper(double dt, CourseOut o)
        {
            if (o.Capsized) { _k = null; KeeperMode = null; return; }
            if (Cfg.handBack && OnTakeover != null && !(_manualGybe && _g != null) && (CanTakeOver == null || CanTakeOver()))
            {
                double c1 = Clearance(o.Px, o.Pz); ShoreGrad(o.Px, o.Pz, out double g1x, out double g1z);
                double tw1 = Math.Cos(o.Heading) * g1x - Math.Sin(o.Heading) * g1z;
                double ahead = c1 < Cfg.keepClear ? 1 : PathClear(o.Px, o.Pz, o.Heading, Cfg.handBackAt);
                if ((ahead != 0 && tw1 < 0.25) || (c1 < Cfg.handBackNear && tw1 < -0.1))
                {
                    HandBackCount++;
                    TakeOver(o);
                    OnTakeover();
                    return;
                }
            }
            int side = _sim.St.TackSide;
            if (_k != null)
            {
                if (Math.Abs(_sim.Ctl.Twa - _k.sent) > 0.01) { _k = null; KeeperMode = null; return; }
                _k.sent = Approach(_sim.Ctl.Twa, _k.target, Cfg.keepRate * dt);
                _sim.SetControls(new ControlPatch { Twa = _k.sent });
                if ((Math.Abs(_k.sent - _k.target) < 0.01 && Math.Abs(WrapPi(o.Heading - PsiOf(_k.target, side))) < 4 * D2R) || _sim.St.T - _k.t0 > 15) { _k = null; KeeperMode = null; }
                return;
            }
            double twa = _sim.Ctl.Twa, c0 = Clearance(o.Px, o.Pz);
            double hit = c0 < Cfg.keepClear ? 1 : PathClear(o.Px, o.Pz, o.Heading, Math.Max(Cfg.keepProbe, Cfg.keepGybeAt));
            ShoreGrad(o.Px, o.Pz, out double grx, out double grz);
            double toward = Math.Cos(o.Heading) * grx - Math.Sin(o.Heading) * grz;
            bool closing = c0 < Cfg.keepNear && toward < -0.1;
            if (hit == 0 && !closing) return;
            double? target = null;
            for (double t = Math.Floor(twa + 0.5) - 10; t >= Cfg.keepMinTwa; t -= 5)
            {
                double psi = PsiOf(t, side), away = Math.Cos(psi) * grx - Math.Sin(psi) * grz;
                if (PathClear(o.Px, o.Pz, psi, Cfg.keepProbe) == 0 && (c0 >= Cfg.keepNear || away >= 0.05)) { target = Math.Max(Cfg.keepMinTwa, t - 5); break; }
            }
            if (target.HasValue)
            {
                if (!closing && !(hit != 0 && hit <= Cfg.keepHeadUpAt)) return;
                _k = new Keep { target = target.Value, sent = twa, t0 = _sim.St.T };
                KeeperMode = "head-up"; KeeperCount++;
                return;
            }
            _manualGybe = true;
            _cmdTwa = _sim.Ctl.Twa; _cmdMain = _sim.Ctl.MainSheet; _cmdJib = _sim.Ctl.JibSheet; _cmdCrew = _sim.Ctl.CrewMode;
            BeginGybe(side > 0 ? "east" : "west");
            _g.keeper = true;
            KeeperMode = "gybe"; KeeperCount++;
        }

        void RecoverHere(CourseOut o)
        {
            bool east = _sim.St.TackSide > 0;
            double px = Clamp(o.Px, Mk.xW + 20, Mk.xE - 20), pz = CorridorZ(px, Cfg.offset);
            TrimFor(90, out double m, out double j);
            _cmdTwa = 90; _cmdMain = m; _cmdJib = j; _cmdCrew = CrewMode.Trapeze;
            _legTwa = 90;
            _sim.Reset(new ResetOptions { Controls = new ControlPatch { Twa = 90, MainSheet = _cmdMain, JibSheet = _cmdJib, CrewMode = CrewMode.Trapeze, AutoRake = true }, U0 = 2, Px = px, Pz = pz, TackSide = east ? 1 : -1 });
            _legStartT = _sim.St.T;
            Send(true);
            SetPhase(east ? "reach-east" : "reach-west");
        }
    }
}
