// TakeoffDemo.cs — demo.js: the deterministic "Watch takeoff" script. Same script for every foil, so J, Z and T can be
// compared fairly. It drives the sim controls on the fixed physics step and reports stages for the HUD and camera.
using System;
using System.Collections.Generic;

namespace FoilLab.Sim
{
    public sealed class TakeoffDemo
    {
        public const double Tws = 15, Twa = 100, Rake = 4.5;           // DEMO_CONDITIONS
        public const double StartX = 480, StartOffset = 90;             // DEMO_START (world x, m off the shore)
        public static readonly string[] StageKeys = { "displacement", "skimming", "liftoff", "flight" };

        public struct Stage { public int Index, Count; public string Key, Title, Text; }

        static readonly Dictionary<string, (string title, string text)> TEXT = new Dictionary<string, (string, string)>
        {
            ["displacement"] = ("Displacement", "Sheets eased, crew on the tramp. The hulls carry the full 395 lb and push a bow wave."),
            ["skimming"] = ("Hull skimming", "Sheets on, crew out on the wire and aft. Foil lift is taking weight off the hulls and the drag hump drops away."),
            ["liftoff"] = ("Liftoff", "Both hulls clear the water. The foils now carry the whole boat."),
            ["flightJ"] = ("Steady flight", "The J arm pierces the surface: climb higher and less of it is wet, so lift falls and the boat settles. Self-correcting."),
            ["flightZ"] = ("Steady flight", "The 45° canted section sheds lift as the boat climbs; the flat tip carries the rest. Mostly self-correcting, with small height wobbles."),
            ["flightT"] = ("Unstable flight", "A flat T wing makes the same lift at any depth, so nothing stops the climb until it breaches, ventilates and drops. Watch it porpoise."),
            ["flightN"] = ("Steady flight", "The J arm pierces the surface: climb higher and less of it is wet, so lift falls and the boat settles. Self-correcting."),
        };
        static readonly string[] CAMERAS = { "orbit", "follow", "bow", "follow" };   // stage 1 opens on Orbit

        // hooks
        public Action<Stage> OnStage;
        public Action<ControlPatch> OnControls;
        public Action<string, double> OnCamera;      // preset, duration s
        public Action<string> OnToast;
        public Action OnDone;
        public Func<ResetOptions> StartPose;         // near the beach when the shore is known (px, pz, tackSide)

        readonly FoilSim _sim;
        bool _playing; double _t; int _stage = -1; double? _liftT; FoilType _foil = FoilType.J; bool _ventPrev; int _ventCount; double? _doneAt;

        sealed class Ramp { public double From, To, T, Dur; }
        enum RampKey { JibFurl, MainSheet, JibSheet, CrewX }
        readonly SortedDictionary<RampKey, Ramp> _ramps = new SortedDictionary<RampKey, Ramp>();
        readonly List<RampKey> _done = new List<RampKey>(4);

        public TakeoffDemo(FoilSim sim) { _sim = sim; }

        public bool Playing => _playing;
        public int StageIndex => _stage;
        public double Time => _t;

        void SetStage(int i)
        {
            _stage = i;
            string key = StageKeys[i];
            var tx = key == "flight" ? TEXT["flight" + _foil] : TEXT[key];
            OnStage?.Invoke(new Stage { Index = i, Count = StageKeys.Length, Key = key, Title = tx.title, Text = tx.text });
            OnCamera?.Invoke(CAMERAS[i], i == 0 ? 0.01 : 2.0);
        }

        double CtlValue(RampKey k) => k == RampKey.JibFurl ? _sim.Ctl.JibFurl : k == RampKey.MainSheet ? _sim.Ctl.MainSheet : k == RampKey.JibSheet ? _sim.Ctl.JibSheet : _sim.Ctl.CrewX;
        void StartRamp(RampKey k, double to, double dur) { _ramps[k] = new Ramp { From = CtlValue(k), To = to, T = 0, Dur = dur }; }

        public void Start()
        {
            _foil = _sim.Ctl.Foil;
            var init = new ControlPatch
            {
                Tws = Tws, Twa = Twa, Rake = Rake, Foil = _foil, MainSheet = 8, JibSheet = 8, JibFurl = 0, CrewX = 0.2,
                CrewMode = CrewMode.Tramp, AutoRake = false,
            };
            var pose = StartPose?.Invoke();
            _sim.Reset(new ResetOptions { Controls = init, U0 = 1.6, Px = pose?.Px, Pz = pose?.Pz, TackSide = pose?.TackSide });
            _ramps.Clear();
            OnControls?.Invoke(init);
            _playing = true; _t = 0; _liftT = null; _ventPrev = false; _ventCount = 0; _doneAt = null;
            SetStage(0);
            StartRamp(RampKey.JibFurl, 1, 2.5);   // roll out the jib
        }

        public void Stop() { _playing = false; _ramps.Clear(); }

        /// <summary>Call once per fixed physics step, after FoilSim.Step.</summary>
        public void Tick(SimOutput o, double h)
        {
            if (!_playing) return;
            _t += h;
            // ramps (JS iterates them in insertion order; the keys never collide in time, so a fixed order is equivalent)
            ControlPatch changed = null;
            _done.Clear();
            foreach (var kv in _ramps)
            {
                var r = kv.Value;
                r.T += h;
                double f = Math.Min(1, r.T / r.Dur);
                double v = r.From + (r.To - r.From) * (f * f * (3 - 2 * f));
                double rv = JsRound(v * 1000) / 1000;
                changed = changed ?? new ControlPatch();
                switch (kv.Key)
                {
                    case RampKey.JibFurl: changed.JibFurl = rv; break;
                    case RampKey.MainSheet: changed.MainSheet = rv; break;
                    case RampKey.JibSheet: changed.JibSheet = rv; break;
                    case RampKey.CrewX: changed.CrewX = rv; break;
                }
                if (f >= 1) _done.Add(kv.Key);
            }
            foreach (var k in _done) _ramps.Remove(k);
            if (changed != null) { _sim.SetControls(changed); OnControls?.Invoke(changed); }

            // scripted crew actions at fixed times
            if (_stage == 0 && Math.Abs(_t - 7.5) < h / 2) { StartRamp(RampKey.MainSheet, 78, 1.5); StartRamp(RampKey.JibSheet, 78, 1.5); }
            if (_stage == 0 && Math.Abs(_t - 8.3) < h / 2)
            {
                var c = new ControlPatch { CrewMode = CrewMode.Hike }; _sim.SetControls(c); OnControls?.Invoke(c);
            }
            // only count lift once the sheets are on and the crew is hiking
            if (_stage == 0 && ((o.LiftPct > 30 && _t > 8.5) || o.SpeedKt > 9))
            {
                SetStage(1);
                var c = new ControlPatch { CrewMode = CrewMode.Trapeze }; _sim.SetControls(c); OnControls?.Invoke(c);
                StartRamp(RampKey.CrewX, -1, 1.5);
            }
            if (_stage == 1 && o.Flight > 0.99)
            {
                SetStage(2); _liftT = _t;
                var c = new ControlPatch { AutoRake = true }; _sim.SetControls(c); OnControls?.Invoke(c);
            }
            if (_stage == 2 && _t - _liftT.Value > 3.5) SetStage(3);

            // ventilation events (any main foil)
            bool vent = o.Ventilating[0] || o.Ventilating[1];
            if (vent && !_ventPrev && _stage >= 2)
            {
                _ventCount++;
                if (_foil == FoilType.T && (_ventCount == 1 || _ventCount == 3))
                    OnToast?.Invoke(_ventCount == 1
                        ? "Breach! The T wing reached the surface and ventilated. Lift collapses."
                        : "Again: climb, breach, ventilate, drop. That repeating cycle is the T foil's height instability.");
            }
            _ventPrev = vent;
            if (_stage == 3 && _doneAt == null) _doneAt = _t + (_foil == FoilType.T ? 14 : 10);
            if (_doneAt != null && _t >= _doneAt.Value) { _playing = false; OnDone?.Invoke(); }
        }

        // JS Math.round (V8: ceil, then step back if that overshot by more than a half): halves round toward +∞
        static double JsRound(double v) { double c = Math.Ceiling(v); if (c - 0.5 > v) c -= 1.0; return c; }
    }

    /// <summary>course.js trimFor: sheets (0 = fully eased … 100 = sheeted hard) for a true wind angle.</summary>
    public static class TrimSchedule
    {
        static readonly double[][] TRIM =
        {
            new double[] { 60, 86, 86 }, new double[] { 75, 84, 84 }, new double[] { 90, 80, 80 }, new double[] { 105, 74, 74 },
            new double[] { 120, 64, 62 }, new double[] { 140, 50, 46 }, new double[] { 160, 38, 34 }, new double[] { 180, 28, 24 },
        };

        public static void TrimFor(double twa, out double mainSheet, out double jibSheet)
        {
            double a = SimMath.Clamp(twa, TRIM[0][0], 180);
            for (int i = 1; i < TRIM.Length; i++)
            {
                if (a <= TRIM[i][0])
                {
                    var p = TRIM[i - 1]; var q = TRIM[i]; double t = (a - p[0]) / (q[0] - p[0]);
                    mainSheet = SimMath.Lerp(p[1], q[1], t); jibSheet = SimMath.Lerp(p[2], q[2], t);
                    return;
                }
            }
            mainSheet = TRIM[TRIM.Length - 1][1]; jibSheet = TRIM[TRIM.Length - 1][2];
        }
    }
}
