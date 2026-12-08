// FoilLabTelemetry.cs — ui.js's telemetry strip in UI Toolkit: Speed (kt), Ride (cm, with the in water / skimming /
// flying chip from the hull clearance), Pitch / Roll (°, + = heeling to leeward), Lift / weight (% with the bar to 150 %,
// the 100 % mark, "vent" on the leeward foil, the rake in use and "auto" while the flight-rake schedule drives it),
// Helm / Wind (rudder °, wind at the mast kt, puff / lull / shift) and the 10 s ride sparkline. app.js feeds it every
// 100 ms; the sparkline redraws at about 15 Hz. Setup: its own UIDocument (FoilLabPanel clears its document root).
using System.Collections.Generic;
using System.Globalization;
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.UIElements;

namespace FoilLab
{
    [RequireComponent(typeof(UIDocument))]
    public sealed class FoilLabTelemetry : MonoBehaviour
    {
        [SerializeField] SimRunner runner;

        const float LiftBarMax = 150f, SparkWindow = 10f;   // ui.js LIFT_BAR_MAX, SPARK_WINDOW_MS
        static readonly Color Orange = new Color32(0xE6, 0x7E, 0x22, 255), Calm = new Color(120 / 255f, 170 / 255f, 220 / 255f, 0.45f);

        VisualElement _strip, _liftFill, _spark, _liftCell;
        Label _speed, _ride, _chip, _pitch, _roll, _lift, _vent, _rake, _rud, _wind, _windSub;
        readonly List<Vector2> _samples = new List<Vector2>();
        float _teleAt = -1, _sparkAt;

        void OnEnable()
        {
            var root = GetComponent<UIDocument>().rootVisualElement;
            _strip = FoilLabPanel.Row();
            Style(_strip, s => { s.position = Position.Absolute; s.left = 16; s.bottom = 16; s.backgroundColor = FoilLabPanel.Glass; s.SetRadius(14); s.SetPadding(8, 10); s.alignItems = Align.FlexEnd; });
            root.Add(_strip);

            var c = Cell("Speed"); _speed = Value(c, "kt");
            c = Cell("Ride"); _chip = FoilLabPanel.Text("", 10, FoilLabPanel.Ink); Style(_chip, s => { s.SetRadius(6); s.SetPadding(1, 5); s.marginLeft = 4; s.display = DisplayStyle.None; });
            c[0].Add(_chip); _ride = Value(c, "cm");
            c = Cell("Pitch / Roll"); var pr = FoilLabPanel.Row(); pr.style.alignItems = Align.FlexEnd; c.Add(pr);
            _pitch = Big(pr); pr.Add(Small("°")); pr.Add(Small(" / ")); _roll = Big(pr); pr.Add(Small("°"));
            _liftCell = c = Cell("Lift / weight"); var lv = FoilLabPanel.Row(); lv.style.alignItems = Align.FlexEnd; c.Add(lv);
            _lift = Big(lv); lv.Add(Small("%")); _vent = Small(" vent"); _vent.style.color = Orange; _vent.style.display = DisplayStyle.None; lv.Add(_vent);
            var bar = new VisualElement(); Style(bar, s => { s.height = 4; s.width = 96; s.backgroundColor = new Color(1, 1, 1, 0.12f); s.SetRadius(2); s.marginTop = 3; }); c.Add(bar);
            _liftFill = new VisualElement(); Style(_liftFill, s => { s.height = 4; s.width = 0; s.backgroundColor = FoilLabPanel.Accent; s.SetRadius(2); }); bar.Add(_liftFill);
            var mark = new VisualElement(); Style(mark, s => { s.position = Position.Absolute; s.left = new Length(100 / LiftBarMax * 100, LengthUnit.Percent); s.top = -2; s.width = 1; s.height = 8; s.backgroundColor = FoilLabPanel.Ink; }); bar.Add(mark);
            _rake = FoilLabPanel.Text("", 10, FoilLabPanel.Dim); c.Add(_rake);
            c = Cell("Helm / Wind"); var hw = FoilLabPanel.Row(); hw.style.alignItems = Align.FlexEnd; c.Add(hw);
            _rud = Big(hw); hw.Add(Small("°")); hw.Add(Small(" / ")); _wind = Big(hw); hw.Add(Small("kt"));
            _windSub = FoilLabPanel.Text("", 10, FoilLabPanel.Dim); c.Add(_windSub);
            c = Cell("Ride · 10 s");
            _spark = new VisualElement(); Style(_spark, s => { s.width = 96; s.height = 28; }); c.Add(_spark);
            _spark.generateVisualContent += DrawSpark;
        }

        void OnDisable() { if (_strip != null) _strip.RemoveFromHierarchy(); }

        void Update()
        {
            var sim = runner != null ? runner.Sim : null;
            if (sim == null || sim.Out == null) return;
            float t = Time.time;
            if (t - _teleAt > 0.1f)
            {
                _teleAt = t;
                var o = sim.Out;
                int lee = o.CrewSide > 0 ? 0 : 1;
                // app.js setTelemetry feed
                _speed.text = System.Math.Max(0, o.U / SimMath.KT).ToString("0.0", CultureInfo.InvariantCulture);
                int r = (int)System.Math.Floor(o.Ride * 100 + 0.5);   // JS Math.round
                _ride.text = r < 0 ? "−" + (-r) : r.ToString(CultureInfo.InvariantCulture);
                _samples.Add(new Vector2(t, (float)(o.Ride * 100)));
                _pitch.text = Signed(o.Pitch * SimMath.R2D, 1);
                _roll.text = Signed(-o.Roll * o.CrewSide * SimMath.R2D, 1);
                double lp = o.LiftPct;
                _lift.text = System.Math.Max(0, System.Math.Floor(lp + 0.5)).ToString("0", CultureInfo.InvariantCulture);
                _liftFill.style.width = new Length(Mathf.Clamp01((float)lp / LiftBarMax) * 100, LengthUnit.Percent);
                _liftFill.style.backgroundColor = lp > 100 ? Orange : FoilLabPanel.Accent;
                _vent.style.display = o.Ventilating[lee] ? DisplayStyle.Flex : DisplayStyle.None;
                bool autoRake = o.AutoRake && System.Math.Abs(o.Rake - sim.Ctl.Rake) > 0.05;
                _rake.text = $"rake {Minus(o.Rake.ToString("0.0", CultureInfo.InvariantCulture))}°{(autoRake ? " · auto" : "")}";
                _rud.text = Signed(o.RudderDeg, 0);
                _wind.text = o.WindKt.ToString("0.0", CultureInfo.InvariantCulture);
                string pf = o.Puff > 0.35 ? "puff" : o.Puff < -0.25 ? "lull" : "";
                string sh = System.Math.Abs(o.WindShiftDeg) >= 1 ? $"shift {Signed(o.WindShiftDeg, 0)}°" : "";
                _windSub.text = pf.Length > 0 && sh.Length > 0 ? pf + " · " + sh : pf + sh;
                // ride chip from out.flight: < 0.05 in water, up to 0.99 skimming, above that flying
                string chip = o.Flight < 0.05 ? "in water" : o.Flight > 0.99 ? "flying" : "skimming";
                _chip.text = chip; _chip.style.display = DisplayStyle.Flex;
                _chip.style.backgroundColor = chip == "flying" ? new Color(FoilLabPanel.Accent.r, FoilLabPanel.Accent.g, FoilLabPanel.Accent.b, 0.4f) : chip == "skimming" ? new Color(Orange.r, Orange.g, Orange.b, 0.4f) : new Color(1, 1, 1, 0.14f);
            }
            if (t - _sparkAt > 0.066f) { _sparkAt = t; _spark.MarkDirtyRepaint(); }
        }

        void DrawSpark(MeshGenerationContext ctx)
        {
            float cutoff = Time.time - SparkWindow;
            while (_samples.Count > 0 && _samples[0].x < cutoff) _samples.RemoveAt(0);
            if (_samples.Count > 1200) _samples.RemoveRange(0, _samples.Count - 1200);
            var rc = _spark.contentRect; float W = rc.width, H = rc.height;
            if (_samples.Count < 2 || W <= 0 || H <= 0) return;
            float lo = float.PositiveInfinity, hi = float.NegativeInfinity;
            foreach (var s in _samples) { if (s.y < lo) lo = s.y; if (s.y > hi) hi = s.y; }
            if (hi - lo < 20) { float m = (hi + lo) / 2; lo = m - 10; hi = m + 10; }
            float pad = (hi - lo) * 0.12f; lo -= pad; hi += pad;
            const float pY = 2;
            float Y(float v) => pY + (1 - (v - lo) / (hi - lo)) * (H - 2 * pY);
            float X(float tt) => (tt - cutoff) / SparkWindow * W;
            var p = ctx.painter2D;
            if (lo < 0 && hi > 0)   // calm-water line, dashed
            {
                p.strokeColor = Calm; p.lineWidth = 1;
                for (float x = 0; x < W; x += 6) { p.BeginPath(); p.MoveTo(new Vector2(x, Y(0))); p.LineTo(new Vector2(Mathf.Min(W, x + 3), Y(0))); p.Stroke(); }
            }
            p.strokeColor = Orange; p.lineWidth = 1.5f; p.lineJoin = LineJoin.Round;
            p.BeginPath();
            p.MoveTo(new Vector2(X(_samples[0].x), Y(_samples[0].y)));
            for (int i = 1; i < _samples.Count; i++) p.LineTo(new Vector2(X(_samples[i].x), Y(_samples[i].y)));
            p.Stroke();
        }

        // ui.js signed / minus: U+2212 for negatives, no sign on a zero
        static string Signed(double v, int dp)
        {
            string r = System.Math.Abs(v).ToString(dp == 0 ? "0" : "0." + new string('0', dp), CultureInfo.InvariantCulture);
            if (System.Math.Round(System.Math.Abs(v), dp) == 0) return r;
            return (v > 0 ? "+" : "−") + r;
        }
        static string Minus(string s) => s.Replace("-", "−");

        static void Style(VisualElement e, System.Action<IStyle> f) => f(e.style);
        VisualElement Cell(string key)
        {
            var c = new VisualElement(); Style(c, s => { s.marginLeft = 8; s.marginRight = 8; });
            var head = FoilLabPanel.Row(); head.style.alignItems = Align.Center; c.Add(head);
            head.Add(FoilLabPanel.Text(key.ToUpperInvariant(), 10, FoilLabPanel.Dim));
            _strip.Add(c);
            return c;
        }
        Label Value(VisualElement cell, string unit)
        {
            var row = FoilLabPanel.Row(); row.style.alignItems = Align.FlexEnd; cell.Add(row);
            var b = Big(row); row.Add(Small(unit));
            return b;
        }
        static Label Big(VisualElement parent) { var l = FoilLabPanel.Text("0", 20, FoilLabPanel.Ink); l.style.unityFontStyleAndWeight = FontStyle.Bold; parent.Add(l); return l; }
        static Label Small(string t) { var l = FoilLabPanel.Text(t, 11, FoilLabPanel.Dim); l.style.marginLeft = 2; l.style.marginBottom = 3; return l; }
    }
}
