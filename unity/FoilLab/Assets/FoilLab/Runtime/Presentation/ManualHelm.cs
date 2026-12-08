// ManualHelm.cs — app.js's Manual helm (manualStep, syncSimHelm, manualTrim) with its three assist levels:
//   Full  — the crew trims (W/S = power), moves the weight, sets the rake, dumps the main in a gust
//   Sport — you trim (W/S = sheets in / out); the crew still moves the weight, sets the rake and dumps the main
//   Sim   — W/S sheets, R/V crew out / in, Z/X rake down / up; the crew dumps the main only as a last resort
// A/D steer: on the tiller (dynamic yaw: travel shrinks with speed, eases back to the Q/E helm trim when let go), or the
// target TWA in classic mode. Writes the SimRunner settings' controls, as the web's ui.setControls → sim.setControls; the
// runner applies them (with the TWA left to the sim while on the tiller). Off = the built-in helmsman holds the TWA.
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    [DefaultExecutionOrder(-200)]   // before SimRunner applies the controls
    public sealed class ManualHelm : MonoBehaviour
    {
        public enum Assist { Full, Sport, Sim }
        [SerializeField] SimRunner runner;
        [SerializeField] bool manual = true;
        [SerializeField] Assist assist = Assist.Full;
        [SerializeField] bool classicYaw;                        // app.js ?yaw=classic: A/D move the target TWA
        [Range(0, 1)] [SerializeField] float power = 0.8f;
        [SerializeField] bool autoRake = true;

        const double TWA_MIN = 40, TWA_MAX = 175, STEER_RATE = 32, POWER_RATE = 0.55, SHEET_RATE = 35, RAKE_RATE = 1.5;
        const double TILLER_MAX = 30, TILLER_RATE = 50, TILLER_RETURN = 12, TRIM_RATE = 3;
        static readonly double[][] MANUAL_TRIM = { new[] { 40.0, 92, 92 }, new[] { 60.0, 86, 86 }, new[] { 75.0, 84, 84 }, new[] { 90.0, 80, 80 }, new[] { 105.0, 74, 74 },
            new[] { 120.0, 64, 62 }, new[] { 140.0, 50, 46 }, new[] { 160.0, 38, 34 }, new[] { 180.0, 28, 24 } };

        bool _autoTrim = true, _autoCrew = true; double _crewAt = -1e9, _tiller, _trim, _twa = double.NaN;
        SimOutput _o;

        public bool Manual { get => manual; set => manual = value; }
        public Assist Level { get => assist; set => SetAssist(value); }
        public float Power => power;

        void OnEnable() { if (runner != null) runner.Stepped += OnStep; SetAssist(assist); }
        void OnDisable() { if (runner != null) runner.Stepped -= OnStep; }
        void OnStep(SimOutput o) => _o = o;

        public void SetAssist(Assist a)
        {
            assist = a;
            _autoTrim = a == Assist.Full; _autoCrew = a != Assist.Sim; autoRake = a != Assist.Sim;
        }

        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
        static double TillerLimit(double kt) => System.Math.Max(8, TILLER_MAX / (1 + System.Math.Max(kt, 0) / 10));

        /// <summary>app.js manualTrim: main / jib sheet % for a true wind angle.</summary>
        public static void ManualTrim(double twa, out double main, out double jib)
        {
            var T = MANUAL_TRIM; double a = System.Math.Min(System.Math.Max(twa, T[0][0]), 180);
            for (int i = 1; i < T.Length; i++)
                if (a <= T[i][0]) { var p = T[i - 1]; var q = T[i]; double t = (a - p[0]) / (q[0] - p[0]); main = p[1] + (q[1] - p[1]) * t; jib = p[2] + (q[2] - p[2]) * t; return; }
            main = T[T.Length - 1][1]; jib = T[T.Length - 1][2];
        }

        void Update()
        {
            if (runner == null || runner.Sim == null || runner.Settings == null) return;
            var c = runner.Settings.controls;   // the shared control state (the web's UI sliders)
            var sim = runner.Sim; var st = sim.St;
            double dt = Time.deltaTime;
            double kt = _o != null ? _o.SpeedKt : 0;

            // syncSimHelm: the player's tiller only in Manual with dynamic yaw; else the built-in helmsman holds the TWA
            bool demo = runner.Demo != null && runner.Demo.Playing;   // app.js demoActive: the demo has the helm
            var want = manual && !classicYaw && !demo ? HelmMode.Rudder : HelmMode.Twa;
            if (c.Helm != want)
            {
                if (want == HelmMode.Rudder) { _tiller = _o != null ? _o.RudderDeg : 0; c.Rudder = _tiller; }
                else if (_o != null && !double.IsNaN(_o.TwaTrue)) c.Twa = Clamp(_o.TwaTrue, TWA_MIN, TWA_MAX);   // she picks up the heading she has now
                c.Helm = want;
            }
            // the main-dumping crew: off only for a Sim sailor in Manual
            c.AutoEase = manual && !demo && assist == Assist.Sim ? AutoEase.Late : AutoEase.On;
            if (!manual || demo) return;
            c.AutoRake = autoRake;

            int side = st.TackSide < 0 ? -1 : 1;
            int steer = (FoilLabInput.Held(FoilLabInput.K.A) ? 1 : 0) - (FoilLabInput.Held(FoilLabInput.K.D) ? 1 : 0);   // +1 port
            if (c.Helm == HelmMode.Rudder)
            {
                double lim = TillerLimit(kt);
                int tr = (FoilLabInput.Held(FoilLabInput.K.Q) ? 1 : 0) - (FoilLabInput.Held(FoilLabInput.K.E) ? 1 : 0);
                if (tr != 0) _trim = Clamp(_trim + tr * TRIM_RATE * dt, -lim / 2, lim / 2);
                if (steer != 0) _tiller += steer * TILLER_RATE / (1 + kt / 15) * dt;
                else _tiller += Clamp(_trim - _tiller, -TILLER_RETURN * dt, TILLER_RETURN * dt);
                _tiller = Clamp(_tiller, -lim, lim);
                c.Rudder = _tiller;
                _twa = _o != null ? _o.TwaTrue : c.Twa;
            }
            else
            {
                if (double.IsNaN(_twa) || steer == 0) _twa = c.Twa;
                if (steer != 0) { _twa = Clamp(_twa + steer * side * STEER_RATE * dt, TWA_MIN, TWA_MAX); c.Twa = _twa; }
            }

            int pw = (FoilLabInput.Held(FoilLabInput.K.W) ? 1 : 0) - (FoilLabInput.Held(FoilLabInput.K.S) ? 1 : 0);
            if (pw != 0 && assist == Assist.Full) { power = (float)Clamp(power + pw * POWER_RATE * dt, 0, 1); _autoTrim = true; }
            else if (pw != 0)
            {   // Sport / Sim: W/S pull the sheets in / ease them, main and jib together
                _autoTrim = false;
                double d = pw * SHEET_RATE * dt;
                c.MainSheet = Clamp(c.MainSheet + d, 0, 100); c.JibSheet = Clamp(c.JibSheet + d, 0, 100);
            }
            if (!_autoCrew)
            {   // Sim: R / V step the crew out / in, one step per 0.35 s held
                int cw = (FoilLabInput.Held(FoilLabInput.K.R) ? 1 : 0) - (FoilLabInput.Held(FoilLabInput.K.V) ? 1 : 0);
                if (cw != 0 && st.T - _crewAt > 0.35)
                {
                    int i = (int)c.CrewMode, ni = (int)Clamp(i + cw, 0, 2);
                    if (ni != i) { c.CrewMode = (CrewMode)ni; _crewAt = st.T; }
                }
            }
            if (!autoRake)
            {   // Z / X: rake down / up (the Rake slider's range)
                int rk = (FoilLabInput.Held(FoilLabInput.K.X) ? 1 : 0) - (FoilLabInput.Held(FoilLabInput.K.Z) ? 1 : 0);
                if (rk != 0) c.Rake = Clamp(c.Rake + rk * RAKE_RATE * dt, -2, 6);
            }
            if (_autoTrim)
            {   // the trimmers trim to the wind she actually has
                double twNow = _o != null && !double.IsNaN(_o.TwaTrue) ? _o.TwaTrue : _twa;
                ManualTrim(twNow, out double om, out double oj); double p = power;
                if (twNow < 35) om = 20 + (om - 20) * System.Math.Max(0, (twNow - 20) / 15);   // near the wind: let the main go
                double tm = 6 + (om - 6) * p, tj = 6 + (oj - 6) * p, r = 60 * dt;
                c.MainSheet += Clamp(tm - c.MainSheet, -r, r);
                c.JibSheet += Clamp(tj - c.JibSheet, -r, r);
            }
            if (_autoCrew && st.T - _crewAt > 0.6)
            {   // auto weight: out as she heels to leeward, in as she heels to windward (heel + roll-rate lead)
                int lee = -side; double heel = (st.Ph * lee + 0.35 * st.P * lee) * 57.2958;
                int i = (int)c.CrewMode, ni = heel > 9 ? System.Math.Min(i + 1, 2) : heel < -1.5 ? System.Math.Max(i - 1, 0) : i;
                if (ni != i) { c.CrewMode = (CrewMode)ni; _crewAt = st.T; }
            }
        }
    }
}
