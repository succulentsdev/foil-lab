// FoilLabGraphicsPanel.cs — ui.js's "Graphics settings" dialog (LOOK_SLIDERS / GFX_SECTIONS) in UI Toolkit, with the
// web's labels, ranges, defaults and hints. app.js onLook writes look.js's LOOK and env.refreshLook() copies it into the
// water uniforms; here each slider writes the same uniform component on EnvironmentView's water material:
//   skyTint uLkWave2.w · sssIntensity uSSSIntensity · glitterNear / Far uLkGlit.x / y · reflBlurNear / Far uLkRefl.x / y
//   reflDistortionShore uLkRefl.w · contactDark uLkRefl2.w · shadowBody uLkRefl3.y · foamScale uLkFoam.x · foamBright uLkFoam.w
// Exposure is the day exposure (three's toneMappingExposure, the FL shaders' global; night keeps 1, as app.js). Bloom and
// its threshold go to the scene's URP Volume Bloom (URP's threshold is in gamma space, UnrealBloom's in linear: close,
// not identical). God rays: the density of EnvironmentView's Godrays (FoilLabGodraysFeature), as setGodraysParams.
// The values are re-applied when Day / Night switches, since EnvironmentView then re-applies its baked look.
// Opened from the in-game menu's Fine-tune graphics, or the GFX button. Setup: its own UIDocument (not the panel's).
using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.UIElements;

namespace FoilLab
{
    [RequireComponent(typeof(UIDocument))]
    public sealed class FoilLabGraphicsPanel : MonoBehaviour
    {
        [SerializeField] EnvironmentView environment;
        [Tooltip("Optional: the Volume whose Bloom the sliders drive (else the first Volume with a Bloom override).")]
        [SerializeField] Volume volume;
        [SerializeField] bool showGfxButton = true;

        // ui.js LOOK_SLIDERS
        sealed class L { public string Key, Label, Hint, Fmt, Unit; public float Min, Max, Step, Value; }
        static readonly L[] Sliders =
        {
            new L { Key = "exposure", Label = "Exposure", Min = 0.5f, Max = 2, Step = 0.01f, Value = 1, Fmt = "0.00", Hint = "Overall scene brightness. Higher washes out whites; lower feels like underexposed film." },
            new L { Key = "bloomStrength", Label = "Bloom", Min = 0, Max = 2, Step = 0.01f, Value = 0.5f, Fmt = "0.00", Hint = "Glow intensity on bright surfaces — sun glints, wave crests. 0 = sharp and clinical. 1–2 = painterly halo." },
            new L { Key = "bloomThreshold", Label = "Bloom threshold", Min = 0.5f, Max = 2, Step = 0.01f, Value = 1.2f, Fmt = "0.00", Hint = "Brightness floor for bloom. Lower lets more surfaces glow; raise to restrict it to the sun path and specular peaks only." },
            new L { Key = "godraysDensity", Label = "God rays", Min = 0, Max = 0.1f, Step = 0.001f, Value = 0.02f, Fmt = "0.000", Hint = "Density of volumetric light shafts through the forest and mast. 0 = off. Best at 0.01–0.03; higher reads as haze." },
            new L { Key = "skyTint", Label = "Sky tint", Min = 0, Max = 0.5f, Step = 0.01f, Value = 0.2f, Fmt = "0.00", Hint = "How much horizon sky colour bleeds into the water body. Increases orange at sunset, blue on clear days." },
            new L { Key = "sssIntensity", Label = "Crest SSS glow", Min = 0, Max = 2, Step = 0.05f, Value = 0.6f, Fmt = "0.00", Hint = "Subsurface scatter: turquoise-teal glow at the lit side of wave crests. Best seen in choppy conditions." },
            new L { Key = "glitterNear", Label = "Glitter near", Min = 2, Max = 60, Step = 1, Value = 20, Fmt = "0", Unit = "m", Hint = "Radius of crisp sun-sparkle around the boat. Beyond this range sparkle softens into a broad glow band." },
            new L { Key = "glitterFar", Label = "Glitter far", Min = 20, Max = 400, Step = 5, Value = 160, Fmt = "0", Unit = "m", Hint = "Distance at which sparkle fully fades. Shorter = tighter sun path on water." },
            new L { Key = "reflBlurNear", Label = "Refl. blur near", Min = 0, Max = 8, Step = 0.1f, Value = 0.6f, Fmt = "0.0", Hint = "Mip blur on close reflections. 0 = mirror-sharp. 3+ = soft and painterly. High values feel more natural on lake water." },
            new L { Key = "reflBlurFar", Label = "Refl. blur far", Min = 0, Max = 8, Step = 0.1f, Value = 3.2f, Fmt = "0.0", Hint = "Blur on distant reflections (forest, resort). High values stop far reflections reading as sharp mirrors." },
            new L { Key = "reflDistortionShore", Label = "Shore refl. wobble", Min = 0.5f, Max = 6, Step = 0.1f, Value = 2, Fmt = "0.0", Hint = "Wave-normal bend of far-shore reflections. Higher = more animated watery wobble on the treeline." },
            new L { Key = "contactDark", Label = "Hull contact shadow", Min = 0, Max = 0.8f, Step = 0.02f, Value = 0.38f, Fmt = "0.00", Hint = "Soft dark patch directly under the hulls and where the foil struts pierce the water." },
            new L { Key = "shadowBody", Label = "Wave shadow", Min = 0, Max = 0.5f, Step = 0.01f, Value = 0.22f, Fmt = "0.00", Hint = "How much the boat darkens the water body beneath it. 0 = no shadow. 0.2 = visible dark patch." },
            new L { Key = "foamBright", Label = "Foam brightness", Min = 0.3f, Max = 1.5f, Step = 0.02f, Value = 0.88f, Fmt = "0.00", Hint = "Peak brightness of shore foam and wake. Above 1.0 glints bloom. Below 0.5 = muted grey foam." },
            new L { Key = "foamScale", Label = "Foam scale", Min = 0.5f, Max = 2, Step = 0.05f, Value = 1, Fmt = "0.00", Hint = "Size of foam lace cells. Lower = fine-grained and dry. Higher = loose bubbly clusters." },
        };
        static readonly (string label, string[] keys)[] Sections =
        {
            ("Post-Processing", new[] { "exposure", "bloomStrength", "bloomThreshold", "godraysDensity" }),
            ("Water Surface", new[] { "skyTint", "sssIntensity", "glitterNear", "glitterFar" }),
            ("Reflections", new[] { "reflBlurNear", "reflBlurFar", "reflDistortionShore", "contactDark", "shadowBody" }),
            ("Foam", new[] { "foamBright", "foamScale" }),
        };

        readonly Dictionary<string, float> _v = new Dictionary<string, float>();
        readonly Dictionary<string, Slider> _sl = new Dictionary<string, Slider>();
        VisualElement _panel, _btn;
        bool _lastDay, _touched;

        public bool Open
        {
            get => _panel != null && _panel.style.display == DisplayStyle.Flex;
            set { if (_panel != null) _panel.style.display = value ? DisplayStyle.Flex : DisplayStyle.None; }
        }

        void OnEnable()
        {
            var root = GetComponent<UIDocument>().rootVisualElement;
            foreach (var d in Sliders) _v[d.Key] = d.Value;
            _panel = new VisualElement();
            Style(_panel, s => { s.position = Position.Absolute; s.left = 16; s.top = 64; s.width = 320; s.maxHeight = new Length(80, LengthUnit.Percent); s.backgroundColor = FoilLabPanel.Glass; s.SetRadius(14); s.SetPadding(10, 14); s.display = DisplayStyle.None; });
            root.Add(_panel);
            var head = FoilLabPanel.Row(); head.style.justifyContent = Justify.SpaceBetween; head.style.alignItems = Align.Center; _panel.Add(head);
            head.Add(FoilLabPanel.Text("Graphics", 18, FoilLabPanel.Ink));
            var hb = FoilLabPanel.Row(); head.Add(hb);
            var reset = FoilLabPanel.Btn("Reset", ResetAll); reset.tooltip = "Back to the web build's look values"; hb.Add(reset);
            var close = FoilLabPanel.Btn("✕", () => Open = false); close.tooltip = "Close graphics panel"; hb.Add(close);
            var scroll = new ScrollView(); _panel.Add(scroll);
            foreach (var sec in Sections)
            {
                var s = FoilLabPanel.Section(scroll, sec.label);
                foreach (var k in sec.keys) Row(s, Array.Find(Sliders, d => d.Key == k));
            }
            if (environment != null) _lastDay = environment.Day;
        }

        void Start()
        {
            if (!showGfxButton || FoilLabMenu.Present) return;   // the web hides the GFX button once menu.js runs (Fine-tune graphics)
            _btn = FoilLabPanel.Btn("GFX", () => Open = !Open);
            _btn.tooltip = "Graphics settings";
            Style(_btn, s => { s.position = Position.Absolute; s.left = 16; s.top = 16; s.backgroundColor = FoilLabPanel.Glass; s.SetRadius(12); s.SetPadding(8, 14); });
            GetComponent<UIDocument>().rootVisualElement.Add(_btn);
        }

        void OnDisable() { _panel?.RemoveFromHierarchy(); _btn?.RemoveFromHierarchy(); }

        void Row(VisualElement parent, L d)
        {
            var row = new VisualElement(); row.style.marginBottom = 6; parent.Add(row);
            var top = FoilLabPanel.Row(); top.style.justifyContent = Justify.SpaceBetween; top.style.alignItems = Align.Center; row.Add(top);
            top.Add(FoilLabPanel.Text(d.Label, 13, FoilLabPanel.Ink));
            var right = FoilLabPanel.Row(); right.style.alignItems = Align.Center; top.Add(right);
            var val = FoilLabPanel.Text(Fmt(d, d.Value), 13, FoilLabPanel.Accent); right.Add(val);
            var hint = FoilLabPanel.Text(d.Hint, 11, FoilLabPanel.Dim); hint.style.whiteSpace = WhiteSpace.Normal; hint.style.display = DisplayStyle.None;
            var hb = FoilLabPanel.Btn("▸", null); hb.tooltip = "What does this affect?";
            hb.clicked += () => { bool on = hint.style.display == DisplayStyle.None; hint.style.display = on ? DisplayStyle.Flex : DisplayStyle.None; hb.text = on ? "▾" : "▸"; };
            right.Add(hb);
            var sl = new Slider(d.Min, d.Max) { value = d.Value }; row.Add(sl); row.Add(hint);
            sl.RegisterValueChangedCallback(e =>
            {
                float v = Mathf.Round(e.newValue / d.Step) * d.Step;
                val.text = Fmt(d, v);
                _v[d.Key] = v; _touched = true;
                Apply(d.Key, v);
            });
            _sl[d.Key] = sl;
        }

        static string Fmt(L d, float v) => v.ToString(d.Fmt, CultureInfo.InvariantCulture) + (d.Unit ?? "");

        void ResetAll()
        {
            foreach (var d in Sliders) { _v[d.Key] = d.Value; if (_sl.TryGetValue(d.Key, out var s)) s.value = d.Value; Apply(d.Key, d.Value); }
        }

        void Update()
        {
            // EnvironmentView re-applies its baked look on Day / Night: put the tuned values back on top
            if (environment != null && environment.Day != _lastDay)
            {
                _lastDay = environment.Day;
                if (_touched) foreach (var kv in _v) Apply(kv.Key, kv.Value);
            }
        }

        // app.js onLook
        void Apply(string key, float v)
        {
            var m = environment != null ? environment.WaterMaterial : null;
            switch (key)
            {
                case "exposure": if (environment != null && environment.Day) Shader.SetGlobalFloat("toneMappingExposure", v); break;
                case "bloomStrength": { var b = FindBloom(); if (b != null) b.intensity.Override(v); break; }
                case "bloomThreshold": { var b = FindBloom(); if (b != null) b.threshold.Override(v); break; }
                case "godraysDensity": if (environment != null) environment.Godrays.Density = v; break;
                case "skyTint": SetComp(m, "uLkWave2", 3, v); break;
                case "sssIntensity": if (m != null) m.SetFloat("uSSSIntensity", v); break;
                case "glitterNear": SetComp(m, "uLkGlit", 0, v); break;
                case "glitterFar": SetComp(m, "uLkGlit", 1, v); break;
                case "reflBlurNear": SetComp(m, "uLkRefl", 0, v); break;
                case "reflBlurFar": SetComp(m, "uLkRefl", 1, v); break;
                case "reflDistortionShore": SetComp(m, "uLkRefl", 3, v); break;
                case "contactDark": SetComp(m, "uLkRefl2", 3, v); break;
                case "shadowBody": SetComp(m, "uLkRefl3", 1, v); break;
                case "foamScale": SetComp(m, "uLkFoam", 0, v); break;
                case "foamBright": SetComp(m, "uLkFoam", 3, v); break;
            }
        }

        static void SetComp(Material m, string name, int i, float v)
        {
            if (m == null) return;
            var x = m.GetVector(name); x[i] = v; m.SetVector(name, x);
        }

        Bloom FindBloom()
        {
            if (volume == null)
                foreach (var vo in FindObjectsByType<Volume>(FindObjectsSortMode.None))
                    if (vo.profile != null && vo.profile.Has<Bloom>()) { volume = vo; break; }
            return volume != null && volume.profile != null && volume.profile.TryGet(out Bloom b) ? b : null;
        }

        static void Style(VisualElement e, Action<IStyle> f) => f(e.style);
    }
}
