// FoilLabPanel.cs — ui.js's control panel in UI Toolkit, built in code on a UIDocument: the collapsible "Foil Lab" glass
// panel with the web's sections and labels — Boat (the ten classes), Foil design (J / Z / T / N), Wind & heading (true
// wind 4–22 kt, point of sail 40–180°), Conditions (Night / Day, Auto loop / Manual, Full / Sport / Sim assists, Steady /
// Gusty / Shifty wind), Trim (mainsheet, jib sheet), Crew weight position (fore / aft, Tramp / Hike / Trapeze), Foil rake
// (−2…+6°, Auto / Fixed rake) — plus the camera buttons and a toast line. Every control writes the runner's control
// settings (the web's ui.setControls → sim.setControls), and the sliders follow the sim while the helm or the autopilot
// moves them. As in app.js, touching the helm controls (point of sail, sheets, crew position) takes the boat off the
// autopilot. Also the sea state (Calm / Chop) and the Scene pickers: Sky (palette looks), Water (size, colours,
// flatness) and Firewatch / Classic water, through FirewatchView. The lake, boat and graphics picks
// live in FoilLabMenu (as menu.js moves them out of the panel); the graphics panel and the telemetry strip are their own
// components.
// Setup: a UIDocument with a Panel Settings asset (Create → UI Toolkit → Panel Settings Asset, which also makes the
// default runtime theme), then this component on the same object.
using System;
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.UIElements;

namespace FoilLab
{
    [RequireComponent(typeof(UIDocument))]
    public sealed class FoilLabPanel : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] ManualHelm helm;
        [SerializeField] CourseView course;
        [SerializeField] EnvironmentView environment;
        [SerializeField] CameraRig rig;
        [SerializeField] FirewatchView firewatch;

        internal static readonly Color Glass = new Color(0.06f, 0.09f, 0.13f, 0.72f), Ink = new Color(0.93f, 0.95f, 0.97f), Dim = new Color(0.62f, 0.68f, 0.75f), Accent = new Color(0.36f, 0.78f, 0.93f);
        // app.js WATER_LOOKS: sea size (amp), palette water colours (near, far; -1 = the sky look's) and flatness (NaN = keep)
        static readonly (string id, string label, double amp, int near, int far, double flat)[] WaterLooks =
        {
            ("lake", "Lake (default)", 1, -1, -1, double.NaN), ("glass", "Glassy", 0.2, -1, -1, 0.45), ("mirror", "Mirror calm", 0.04, -1, -1, 0.25),
            ("alpine", "Alpine clear", 0.7, 0x2fa8b0, 0x1a5f8c, double.NaN), ("lagoon", "Tropical lagoon", 0.6, 0x22d0c4, 0x0e86b8, double.NaN),
            ("emerald", "Emerald", 1, 0x1f9a6a, 0x0e5a4a, double.NaN), ("glacial", "Glacial milk", 0.8, 0x8ac8c4, 0x5a9aa8, 0.7),
            ("tannin", "Tannin / bog", 0.8, 0x6a4a2a, 0x2a1e14, double.NaN), ("ocean", "Deep ocean", 2.2, 0x1a4a8a, 0x0a2050, double.NaN),
            ("rough", "Rough & grey", 3.0, 0x4a5a60, 0x26343a, 0.45),
        };
        // app.js WINDS
        static readonly (string id, string label, double gust, double shift)[] Winds = { ("steady", "Steady", 0, 0), ("gusty", "Gusty", 0.25, 0), ("shifty", "Shifty", 0.25, 10) };

        VisualElement _body; Label _toast; float _toastUntil; string _lastPhase;
        readonly List<Action> _refresh = new List<Action>();
        Slider _tws, _twa, _main, _jib, _crewX, _rake;

        void OnEnable()
        {
            var root = GetComponent<UIDocument>().rootVisualElement;
            root.Clear();
            var panel = new VisualElement();
            Style(panel, s => { s.position = Position.Absolute; s.right = 16; s.top = 16; s.width = 320; s.maxHeight = new Length(92, LengthUnit.Percent); });
            root.Add(panel);

            var head = Row(); panel.Add(head);
            Style(head, s => { s.backgroundColor = Glass; s.SetRadius(14); s.SetPadding(10, 14); s.justifyContent = Justify.SpaceBetween; s.alignItems = Align.Center; });
            var titles = new VisualElement(); head.Add(titles);
            titles.Add(Text("Hobie 14 Turbo", 11, Dim, "eyebrow"));
            titles.Add(Text("Foil Lab", 20, Ink));
            var collapse = Btn("–", () => _body.style.display = _body.style.display == DisplayStyle.None ? DisplayStyle.Flex : DisplayStyle.None);
            head.Add(collapse);

            var scroll = new ScrollView(); _body = scroll; panel.Add(scroll);
            Style(scroll, s => { s.backgroundColor = Glass; s.SetRadius(14); s.marginTop = 6; s.SetPadding(8, 12); });

            // Boat
            var boat = Section(scroll, "Boat");
            var boatSeg = Seg(boat);
            foreach (var id in BoatClasses.Ids)
            {
                var p = BoatClasses.Create(id);
                SegBtn(boatSeg, p.Short, () => runner != null && runner.Sim != null && runner.Sim.Boat.Id == id, () => { if (runner == null) return; runner.SetBoatClass(id); if (titles[0] is Label l) l.text = p.Name; }, $"{p.Name}: {p.Sub}");
            }
            // Foil design
            var foil = Section(scroll, "Foil design");
            var foilSeg = Seg(foil);
            foreach (FoilType f in Enum.GetValues(typeof(FoilType)))
                SegBtn(foilSeg, f.ToString(), () => C != null && C.Foil == f, () => { if (C != null) C.Foil = f; });
            // Takeoff demo (demo.js)
            var demo = Section(scroll, "Takeoff demo");
            var demoRow = Seg(demo);
            var demoStatus = Text("", 12, Dim); demoStatus.style.whiteSpace = WhiteSpace.Normal; demo.Add(demoStatus);
            SegBtn(demoRow, "Play", () => runner != null && runner.Demo != null && runner.Demo.Playing, () =>
            {
                if (runner == null) return;
                if (helm != null) helm.Manual = true;
                if (course != null && course.Course != null && course.Course.Enabled) course.Course.Stop();
                var d = runner.PlayDemo(); if (d == null) return;
                d.OnStage = st => demoStatus.text = $"{st.Index + 1} / {st.Count} · {st.Title}: {st.Text}";
                d.OnToast = Toast;
                d.OnCamera = (p, dur) => { if (rig != null) rig.Current = p == "bow" ? CameraRig.Preset.Bow : p == "orbit" ? CameraRig.Preset.Orbit : CameraRig.Preset.Follow; };
                d.OnDone = () => demoStatus.text = "Done. Play again, or take the helm.";
            });
            SegBtn(demoRow, "Reset", () => false, () => { if (runner == null) return; runner.StopDemo(); runner.ResetBoat(); demoStatus.text = ""; });
            // Wind & heading
            var wind = Section(scroll, "Wind & heading");
            _tws = SliderRow(wind, "True wind speed", 4, 22, () => C != null ? (float)C.Tws : 14, v => C.Tws = Snap(v, 0.5), v => $"{v:0.0} kt", false);
            _twa = SliderRow(wind, "Point of sail", 40, 180, () => C != null ? (float)C.Twa : 100, v => C.Twa = Math.Round(v), v => $"{Mathf.RoundToInt(v)}° · {PointOfSail(v)}", true);
            // Conditions
            var cond = Section(scroll, "Conditions");
            var tod = Seg(cond);
            SegBtn(tod, "Night", () => environment != null && !environment.Day, () => { if (environment != null) environment.Day = false; });
            SegBtn(tod, "Day", () => environment != null && environment.Day, () => { if (environment != null) environment.Day = true; });
            var helmSeg = Seg(cond);
            SegBtn(helmSeg, "Auto loop", () => helm != null && !helm.Manual, () => { if (helm != null) helm.Manual = false; }, "Autopilot sails the shoreline loop: NIC, City Park, the Resort, gybe, and back");
            SegBtn(helmSeg, "Manual", () => helm == null || helm.Manual, () => { if (helm != null) helm.Manual = true; });
            var assist = Seg(cond);
            SegBtn(assist, "Full", () => helm != null && helm.Level == ManualHelm.Assist.Full, () => SetAssist(ManualHelm.Assist.Full), "Full: the crew trims the sheets, moves the weight, sets the foil rake and dumps the main in a gust");
            SegBtn(assist, "Sport", () => helm != null && helm.Level == ManualHelm.Assist.Sport, () => SetAssist(ManualHelm.Assist.Sport), "Sport: the crew still moves the weight and dumps the main in a gust; you trim the sheets (W/S) and steer");
            SegBtn(assist, "Sim", () => helm != null && helm.Level == ManualHelm.Assist.Sim, () => SetAssist(ManualHelm.Assist.Sim), "Sim: you steer, trim, move the crew and set the rake; the crew only dumps the main as a last resort");
            var windSeg = Seg(cond);
            foreach (var w in Winds)
            {
                var ww = w;
                SegBtn(windSeg, w.label, () => C != null && C.Gust == ww.gust && C.Shift == ww.shift, () =>
                {
                    if (C == null) return; C.Gust = ww.gust; C.Shift = ww.shift;
                    Toast(ww.id == "steady" ? "Steady wind." : ww.id == "gusty" ? "Gusty: puffs about a quarter over the mean wind roll down the lake." : "Shifty: puffs plus slow shifts of up to about 10°.");
                });
            }
            // Sea state (waves.setMode); Scene: Sky, Water (app.js WATER_LOOKS) and the water mode
            var sea = Seg(cond);
            SegBtn(sea, "Calm", () => runner == null || runner.Settings.waveMode == WaveMode.Calm, () => SetSea(WaveMode.Calm));
            SegBtn(sea, "Chop", () => runner != null && runner.Settings.waveMode == WaveMode.Chop, () => SetSea(WaveMode.Chop));
            var scene = Section(scroll, "Scene");
            var waterNames = new List<string>(WaterLooks.Length);
            foreach (var w in WaterLooks) waterNames.Add(w.label);
            var water = new DropdownField("Water", waterNames, 0); water.style.color = Ink;
            water.RegisterValueChangedCallback(_ =>
            {
                int i = water.index; if (i < 0) return;
                var W = WaterLooks[i];
                if (firewatch != null && firewatch.P != null)   // palette.js setWaterLook(W.c, W.n)
                {
                    var c = new Dictionary<string, int>(); if (W.near >= 0) { c["waterNear"] = W.near; c["waterFar"] = W.far; }
                    var n = new Dictionary<string, double>(); if (!double.IsNaN(W.flat)) n["waterFlat"] = W.flat;
                    firewatch.P.SetWaterLook(c, n); firewatch.Changed();
                }
                if (runner == null) return;
                runner.Settings.waveAmplitude = (float)W.amp;
                runner.Waves?.SetAmpScale(W.amp);
            });
            scene.Insert(1, water);
            // Sky (palette.js SKY_PRESETS): one palette look; at night it switches to day first (app.js onScene)
            var skyNames = new List<string>(PaletteData.SkyPresets.Length);
            foreach (var k in PaletteData.SkyPresets) skyNames.Add(char.ToUpperInvariant(k[0]) + k.Substring(1));
            var sky = new DropdownField("Sky", skyNames, 0); sky.style.color = Ink;
            sky.RegisterValueChangedCallback(_ =>
            {
                int i = sky.index; if (i < 0 || firewatch == null) return;
                if (environment != null && !environment.Day) environment.Day = true;
                firewatch.SetSky(PaletteData.SkyPresets[i]);
            });
            scene.Insert(1, sky);
            // Firewatch / Classic water (app.js onWater)
            var wm = Seg(scene);
            SegBtn(wm, "Firewatch", () => firewatch != null && firewatch.P != null && firewatch.P.FwWater, () => { if (firewatch == null) return; firewatch.SetWaterMode(true); Toast("Firewatch water: palette body colours, sky horizon at grazing angles."); }, "Firewatch water: palette body colours, sky horizon at grazing angles");
            SegBtn(wm, "Classic", () => firewatch != null && firewatch.P != null && !firewatch.P.FwWater, () => { if (firewatch == null) return; firewatch.SetWaterMode(false); Toast("Classic water: the green see-through body, lit by the firewatch sun."); }, "Classic water: the green see-through body, lit by the firewatch sun");
            // Camera
            var camS = Section(scroll, "Camera");
            var camSeg = Seg(camS);
            foreach (CameraRig.Preset p in Enum.GetValues(typeof(CameraRig.Preset)))
            {
                var pp = p; string label = p == CameraRig.Preset.Bow ? "Foil" : p == CameraRig.Preset.Fpv ? "Helm" : p.ToString();
                SegBtn(camSeg, label, () => rig != null && rig.Current == pp, () => { if (rig == null) return; if (pp == CameraRig.Preset.Intro) rig.PlayIntro(); else rig.Current = pp; });
            }
            // Trim
            var trim = Section(scroll, "Trim");
            _main = SliderRow(trim, "Mainsheet", 0, 100, () => C != null ? (float)C.MainSheet : 70, v => C.MainSheet = Math.Round(v), v => $"{Mathf.RoundToInt(v)} %", true);
            _jib = SliderRow(trim, "Jib sheet", 0, 100, () => C != null ? (float)C.JibSheet : 65, v => C.JibSheet = Math.Round(v), v => $"{Mathf.RoundToInt(v)} %", true);
            // Crew
            var crew = Section(scroll, "Crew weight position");
            _crewX = SliderRow(crew, "Fore / aft", -1, 1, () => C != null ? (float)C.CrewX : 0, v => C.CrewX = Snap(v, 0.05), v => Mathf.Abs(v) < 0.025f ? "Centred" : $"{(v > 0 ? "Fwd" : "Aft")} {Mathf.RoundToInt(Mathf.Abs(v) * 100)} %", false);
            var crewSeg = Seg(crew);
            foreach (CrewMode m in Enum.GetValues(typeof(CrewMode)))
            {
                var mm = m;
                SegBtn(crewSeg, m.ToString(), () => C != null && C.CrewMode == mm, () => { if (C == null) return; C.CrewMode = mm; TakeHelm(); });
            }
            // Foil rake
            var rake = Section(scroll, "Foil rake");
            _rake = SliderRow(rake, "Foil rake / AoA", -2, 6, () => C != null ? (float)C.Rake : 2, v => { C.Rake = Snap(v, 0.25); if (C.AutoRake) { C.AutoRake = false; Toast("Auto rake off: you set the rake. Turn Auto rake back on under Foil rake."); } }, v => $"{(v >= 0 ? "+" : "−")}{Mathf.Abs(v):0.00}°", false);
            var rakeSeg = Seg(rake);
            SegBtn(rakeSeg, "Auto rake", () => C != null && C.AutoRake, () => { if (C != null) C.AutoRake = true; }, "Once flying, take rake off as the boat speeds up (the T foil keeps fixed rake)");
            SegBtn(rakeSeg, "Fixed rake", () => C != null && !C.AutoRake, () => { if (C != null) C.AutoRake = false; }, "Fly on the slider's rake");

            _toast = Text("", 14, Ink);
            Style(_toast, s => { s.position = Position.Absolute; s.left = new Length(50, LengthUnit.Percent); s.bottom = 28; s.translate = new Translate(new Length(-50, LengthUnit.Percent), 0); s.backgroundColor = Glass; s.SetRadius(12); s.SetPadding(8, 14); s.display = DisplayStyle.None; s.maxWidth = 560; s.whiteSpace = WhiteSpace.Normal; });
            root.Add(_toast);
        }

        SimControls C => runner != null && runner.Settings != null ? runner.Settings.controls : null;
        static double Snap(float v, double step) => Math.Round(v / step) * step;
        static string PointOfSail(float twa) => twa < 55 ? "close-hauled" : twa < 80 ? "close reach" : twa < 110 ? "beam reach" : twa < 150 ? "broad reach" : "run";

        void SetAssist(ManualHelm.Assist a)
        {
            if (helm == null) return;
            helm.Level = a;
            Toast(a == ManualHelm.Assist.Full ? "Full assists: the crew trims, hikes, sets the rake and dumps the main in a gust. W/S = power."
                : a == ManualHelm.Assist.Sport ? "Sport: you trim the sheets (W/S). The crew still hikes, sets the rake and dumps the main in a gust."
                : "Sim: W/S sheets, R/V crew out / in, Z/X rake. The crew only dumps the main as a last resort.");
        }

        // app.js onSea: waves.setMode and the spectrum's message
        void SetSea(WaveMode m)
        {
            if (runner == null) return;
            runner.Settings.waveMode = m;
            runner.Waves?.SetMode(m);
            bool chop = m == WaveMode.Chop;
            var sp = runner.Settings.spectrum;
            Toast(sp == WaveSpectrum.Jonswap ? (chop ? "Chop on: the wind sea builds about a third steeper over a few seconds." : "Calm: the 10 kt NW lake chop, sized by the wind.")
                : sp == WaveSpectrum.Gerstner4 ? (chop ? "Chop on: short wind chop on top of the swell. It builds over a few seconds." : "Swell only: four lake swells, sized by the wind.")
                : chop ? "Chop on: the short, steep wind waves that 10 to 15 kt raises on the lake. It builds over a few seconds." : "Calm water: just the breeze ripple.");
        }

        // app.js: only the helm (heading, sheets, crew mode) takes the boat off the autopilot
        void TakeHelm() { if (helm != null && !helm.Manual) { helm.Manual = true; Toast("You have the helm (Manual)."); } }

        public void Toast(string msg) { _toast.text = msg; _toast.style.display = DisplayStyle.Flex; _toastUntil = Time.time + 4.5f; }

        void Update()
        {
            foreach (var r in _refresh) r();
            if (_toast != null && _toast.style.display == DisplayStyle.Flex && Time.time > _toastUntil) _toast.style.display = DisplayStyle.None;
            var ca = course != null ? course.Course : null;
            if (ca != null && ca.Phase != _lastPhase)
            {
                if (_lastPhase != null && ca.Enabled)
                    Toast(ca.Phase == "gybe" ? "Gybing: bearing away through dead downwind." : ca.Phase == "reach-east" ? "Reaching east toward the Resort." : ca.Phase == "reach-west" ? "Reaching west toward NIC." : ca.Phase == "capsized" ? "Capsized: righting the boat." : "");
                _lastPhase = ca.Phase;
            }
        }

        // ---- builders ----
        internal static void Style(VisualElement e, Action<IStyle> f) => f(e.style);
        internal static VisualElement Row() { var r = new VisualElement(); r.style.flexDirection = FlexDirection.Row; return r; }
        internal static Label Text(string t, int size, Color c, string cls = null)
        {
            var l = new Label(t); l.style.fontSize = size; l.style.color = c; if (cls != null) l.AddToClassList(cls);
            return l;
        }
        internal static Button Btn(string t, Action a)
        {
            var b = new Button(a) { text = t };
            b.style.backgroundColor = new Color(1, 1, 1, 0.08f); b.style.color = Ink; b.style.SetRadius(8); b.style.SetBorder(0);
            return b;
        }
        internal static VisualElement Section(VisualElement parent, string title)
        {
            var s = new VisualElement(); s.style.marginTop = 10; parent.Add(s);
            var h = Text(title.ToUpperInvariant(), 11, Dim); h.style.marginBottom = 4; h.style.unityFontStyleAndWeight = FontStyle.Bold; s.Add(h);
            return s;
        }
        internal static VisualElement Seg(VisualElement parent)
        {
            var r = Row(); r.style.flexWrap = Wrap.Wrap; r.style.marginBottom = 4; parent.Add(r);
            return r;
        }
        void SegBtn(VisualElement seg, string label, Func<bool> on, Action click, string tip = null)
        {
            var b = Btn(label, click); b.style.flexGrow = 1; b.style.marginRight = 3; b.style.marginBottom = 3; b.style.fontSize = 12;
            if (tip != null) b.tooltip = tip;
            seg.Add(b);
            _refresh.Add(() =>
            {
                bool o = on();
                b.style.backgroundColor = o ? new Color(Accent.r, Accent.g, Accent.b, 0.32f) : new Color(1, 1, 1, 0.08f);
                b.style.color = o ? Color.white : Ink;
            });
        }
        Slider SliderRow(VisualElement parent, string label, float min, float max, Func<float> get, Action<float> set, Func<float, string> fmt, bool helmControl)
        {
            var row = new VisualElement(); row.style.marginBottom = 6; parent.Add(row);
            var top = Row(); top.style.justifyContent = Justify.SpaceBetween; row.Add(top);
            top.Add(Text(label, 13, Ink));
            var val = Text("", 13, Accent); top.Add(val);
            var sl = new Slider(min, max) { value = get() }; row.Add(sl);
            bool dragging = false;
            sl.RegisterCallback<PointerDownEvent>(_ => dragging = true, TrickleDown.TrickleDown);
            sl.RegisterCallback<PointerUpEvent>(_ => dragging = false, TrickleDown.TrickleDown);
            sl.RegisterValueChangedCallback(e =>
            {
                if (C == null || !dragging) return;
                set(e.newValue);
                if (helmControl) TakeHelm();
            });
            _refresh.Add(() => { if (!dragging && C != null) sl.SetValueWithoutNotify(get()); val.text = fmt(sl.value); });
            return sl;
        }
    }

    internal static class FlStyleExt
    {
        public static void SetRadius(this IStyle s, float r) { s.borderTopLeftRadius = r; s.borderTopRightRadius = r; s.borderBottomLeftRadius = r; s.borderBottomRightRadius = r; }
        public static void SetPadding(this IStyle s, float v, float h) { s.paddingTop = v; s.paddingBottom = v; s.paddingLeft = h; s.paddingRight = h; }
        public static void SetBorder(this IStyle s, float w) { s.borderTopWidth = w; s.borderBottomWidth = w; s.borderLeftWidth = w; s.borderRightWidth = w; }
    }
}
