// FoilLabMenu.cs — menu.js in UI Toolkit, built in code on its own UIDocument. A fresh start opens the title screen
// (Lake Sim | Fantasy Voyages) and the shared setup screen (Boat, Lake, Graphics, Sail) with the sim paused behind it.
// Sail stores the picks in FoilLabLaunch (the web's address: ?boat= &lake= &quality=) and in PlayerPrefs (the web's
// localStorage 'foillab.menu' and the quality choice), then reloads the scene, as the web reloads the page; a reload
// with picks goes straight in. In game a Menu button (and M) opens the side panel with the same picks plus Fine-tune
// graphics and Back to title; Esc closes it. Boat switches in place (the panel's class swap); Lake and Graphics reload
// (they are baked in at start: EnvironmentView reads FoilLabLaunch.Gfx in Awake). Only Coeur d'Alene and the web's
// boats exist in this port yet; lakes and fantasy maps are listed, and enabled once their data is wired in the Inspector.
// Menu art: unity/FoilLab/Assets/FoilLab/Resources/FoilLabMenu/*.jpg (copied from assets/menu).
// Setup: a second UIDocument (Sort Order above the panel's) sharing the Panel Settings asset, then this component.
using System;
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UIElements;

namespace FoilLab
{
    /// <summary>What the web keeps in the address: survives the scene reload that Sail, a Lake or a Graphics change does.</summary>
    public static class FoilLabLaunch
    {
        public static bool InGame;
        public static string Game = "lake", Boat = "hobie", Lake = "cda", Gfx, Map;   // Map: a fantasy map id (index.js FANTASY_IDS) or null   // Gfx: "high" | "mobile" | null (scene default)
    }

    [RequireComponent(typeof(UIDocument))]
    public sealed class FoilLabMenu : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] FoilLabPanel panel;
        [SerializeField] FoilLabGraphicsPanel graphics;
        [Tooltip("Open the title screen on a fresh start (the web's bare address). Off: straight into the sim.")]
        [SerializeField] bool titleOnStart = true;

        public static bool Present { get; private set; }

        const string Store = "foillab.menu.", QualityKey = "foillab.quality";
        // menu.js GAMES / LAKE_SUB / GFX; areas.js names; the lakes this port has baked
        static readonly (string id, string name, string sub, string img)[] Games =
        {
            ("lake", "Lake Sim", "Coeur d'Alene and four more real lakes, in the Firewatch look.", "lake-cda"),
            ("fantasy", "Fantasy Voyages", "Ten impossible seas: glowing trenches, sky islands, a caldera.", "fantasy-cover"),
        };
        static readonly (string id, string name, string sub)[] Lakes =
        {
            ("cda", "Lake Coeur d'Alene", "Idaho, home water"), ("tahoe", "Lake Tahoe", "Tahoe City"), ("sfbay", "SF Bay", "Berkeley Circle"),
            ("garda", "Lake Garda", "Riva / Torbole"), ("hoodriver", "Columbia Gorge", "Hood River"),
        };
        static readonly HashSet<string> Baked = new HashSet<string> { "cda" }, BakedMaps = new HashSet<string>();
        // index.js FANTASY_MAPS (id, name, category)
        static readonly (string id, string name, string sub)[] Maps =
        {
            ("bioluminescent-trench", "Bioluminescent Night Trench", "Fantasy"), ("sunken-megacity", "Sunken Megacity", "Fantasy"), ("cloud-sea", "Cloud Sea / Sky Islands", "Fantasy"),
            ("volcanic-caldera", "Volcanic Caldera", "Fantasy"), ("antarctic-labyrinth", "Antarctic Iceberg Labyrinth", "Fantasy"), ("flooded-canopy", "The Flooded Canopy", "Psychedelic"),
            ("prismatic-salt-flats", "The Prismatic Salt Flats", "Psychedelic"), ("astral-coral-reverie", "The Astral Coral Reverie", "Psychedelic"),
            ("clockwork-lotus", "The Clockwork Lotus Sanctuary", "Psychedelic"), ("chromatic-mirage", "The Chromatic Mirage Canyon", "Psychedelic"),
        };
        static readonly (string id, string name, string sub)[] Gfx =
        {
            ("high", "Firewatch", "Full look: reflections, bloom, sharp shadows"), ("mobile", "Lite", "Same style, runs smoother on phones"),
        };

        VisualElement _root, _title, _setup, _sheet, _gear;
        string _game, _boat, _lake, _gfx, _map;
        readonly List<Action> _refresh = new List<Action>();

        void OnEnable()
        {
            Present = true;
            _root = GetComponent<UIDocument>().rootVisualElement;
            _root.Clear();
            _root.pickingMode = PickingMode.Ignore;
            _root.style.position = Position.Absolute; _root.style.left = 0; _root.style.right = 0; _root.style.top = 0; _root.style.bottom = 0;
            var tv = FindFirstObjectByType<TerrainView>();
            if (tv != null) foreach (var l in Lakes) if (tv.HasLake(l.id)) Baked.Add(l.id);
            var fv = FindFirstObjectByType<FantasyMapView>(FindObjectsInactive.Include);
            if (fv != null) foreach (var m in Maps) if (fv.HasMap(m.id)) BakedMaps.Add(m.id);
            ReadPicks();
            if (FoilLabLaunch.InGame || !titleOnStart) Boot();
            else ShowTitle();
        }

        void OnDisable() { Present = false; if (runner != null) runner.Paused = false; }

        // ---- state (menu.js startPicks / sail)
        // quality.js detectTier: a narrow window, at most 4 cores, or a touch device
        static string DeviceGfx() => Screen.width < 820 || SystemInfo.processorCount <= 4 || Application.isMobilePlatform ? "mobile" : "high";
        void ReadPicks()
        {
            if (FoilLabLaunch.InGame) { _game = FoilLabLaunch.Game; _boat = FoilLabLaunch.Boat; _lake = FoilLabLaunch.Lake; _map = FoilLabLaunch.Map; _gfx = FoilLabLaunch.Gfx ?? DeviceGfx(); return; }
            var mp = PlayerPrefs.GetString(Store + "map", ""); _map = BakedMaps.Contains(mp) ? mp : null;
            _game = PlayerPrefs.GetString(Store + "game", "lake") == "fantasy" && BakedMaps.Count > 0 ? "fantasy" : "lake";
            if (_game == "fantasy" && _map == null) foreach (var m in Maps) if (BakedMaps.Contains(m.id)) { _map = m.id; break; }
            var b = PlayerPrefs.GetString(Store + "boat", "hobie"); _boat = Array.IndexOf(BoatClasses.Ids, b) >= 0 ? b : "hobie";
            var l = PlayerPrefs.GetString(Store + "lake", "cda"); _lake = Baked.Contains(l) ? l : "cda";
            var q = PlayerPrefs.GetString(QualityKey, ""); _gfx = q == "high" || q == "mobile" ? q : DeviceGfx();
        }
        void WriteStore() { PlayerPrefs.SetString(Store + "game", _game); PlayerPrefs.SetString(Store + "boat", _boat); PlayerPrefs.SetString(Store + "lake", _lake); PlayerPrefs.SetString(Store + "map", _map ?? ""); PlayerPrefs.Save(); }
        void Go(bool inGame)
        {
            WriteStore();
            PlayerPrefs.SetString(QualityKey, _gfx); PlayerPrefs.Save();
            FoilLabLaunch.InGame = inGame; FoilLabLaunch.Game = _game; FoilLabLaunch.Boat = _boat; FoilLabLaunch.Lake = _lake; FoilLabLaunch.Map = _game == "fantasy" ? _map : null; FoilLabLaunch.Gfx = _gfx;
            SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex);
        }

        // ---- title + setup (menu.js showTitle)
        void ShowTitle()
        {
            if (runner != null) runner.Paused = true;
            SetPanelVisible(false);
            _title = MakeScreen(); _root.Add(_title);
            Style(_title, s => { s.alignItems = Align.Center; s.justifyContent = Justify.Center; });
            var brand = new VisualElement(); brand.style.alignItems = Align.Center; brand.style.marginBottom = 22; _title.Add(brand);
            brand.Add(FoilLabPanel.Text("HYDROFOIL SAILING", 11, FoilLabPanel.Dim));
            var logo = FoilLabPanel.Text("Foil Lab<color=#5CC7ED>.</color>", 48, FoilLabPanel.Ink); logo.enableRichText = true; logo.style.unityFontStyleAndWeight = FontStyle.Bold; brand.Add(logo);
            var games = FoilLabPanel.Row(); _title.Add(games);
            Style(games, s => { s.width = new Length(90, LengthUnit.Percent); s.maxWidth = 1120; s.height = new Length(60, LengthUnit.Percent); s.maxHeight = 520; });
            bool last = PlayerPrefs.HasKey(Store + "game");
            foreach (var g in Games)
            {
                var gg = g; bool ready = g.id == "lake" || BakedMaps.Count > 0;
                var card = Card(g.img, () => { if (!ready) return; _game = gg.id; if (_game == "fantasy" && _map == null) foreach (var m in Maps) if (BakedMaps.Contains(m.id)) { _map = m.id; break; } ShowSetup(); }, ready);
                Style(card, s => { s.flexGrow = 1; s.flexBasis = 0; s.marginLeft = 10; s.marginRight = 10; s.SetRadius(22); });
                var text = CardText(card, g.name, ready ? g.sub : "Coming to the Unity port in Phase 6.", 30, 15);
                var goLbl = FoilLabPanel.Text(!ready ? "Soon" : g.id == _game && last ? "Last sailed  ›" : "Play  ›", 14, FoilLabPanel.Ink);
                Style(goLbl, s => { s.marginTop = 8; s.alignSelf = Align.FlexStart; s.backgroundColor = new Color(1, 1, 1, 0.14f); s.SetRadius(18); s.SetPadding(8, 16); });
                text.Add(goLbl);
                games.Add(card);
            }
            var foot = FoilLabPanel.Text("Keyboard to steer on desktop. Drag to look around.", 13, FoilLabPanel.Dim); foot.style.marginTop = 18; _title.Add(foot);

            _setup = MakeScreen(); _setup.style.display = DisplayStyle.None; _root.Add(_setup);
        }

        void ShowSetup()
        {
            _title.style.display = DisplayStyle.None;
            _setup.Clear(); _refresh.Clear();
            _setup.style.display = DisplayStyle.Flex;
            var bar = FoilLabPanel.Row(); _setup.Add(bar);
            Style(bar, s => { s.alignItems = Align.Center; s.SetPadding(20, 24); });
            var back = FoilLabPanel.Btn("‹", BackToTitle); back.tooltip = "Back to the title screen"; Style(back, s => { s.fontSize = 22; s.width = 40; s.height = 40; s.marginRight = 12; }); bar.Add(back);
            var heads = new VisualElement(); bar.Add(heads);
            heads.Add(FoilLabPanel.Text("LAKE SIM", 11, FoilLabPanel.Dim));
            heads.Add(FoilLabPanel.Text("Set up your sail", 26, FoilLabPanel.Ink));

            var scroll = new ScrollView(); scroll.style.flexGrow = 1; Style(scroll, s => s.SetPadding(0, 24)); _setup.Add(scroll);
            BuildPicks(scroll, false);

            var sailbar = FoilLabPanel.Row(); _setup.Add(sailbar);
            Style(sailbar, s => { s.justifyContent = Justify.SpaceBetween; s.alignItems = Align.Center; s.SetPadding(14, 24); s.backgroundColor = FoilLabPanel.Glass; });
            var sum = FoilLabPanel.Text("", 15, FoilLabPanel.Ink); sum.enableRichText = true; sailbar.Add(sum);
            _refresh.Add(() => sum.text = $"<b>{BoatClasses.Create(_boat).Name}</b>   {(_game == "fantasy" ? MapName(_map) : LakeName(_lake))} · {GfxName(_gfx)}");
            Button sail = null;
            sail = FoilLabPanel.Btn("⛵  Sail", () => { sail.text = "Rigging…"; sail.SetEnabled(false); Go(true); });
            Style(sail, s => { s.fontSize = 17; s.backgroundColor = FoilLabPanel.Accent; s.color = new Color(0.02f, 0.06f, 0.1f); s.SetPadding(10, 28); s.SetRadius(24); });
            sailbar.Add(sail);
            Refresh();
        }

        void BackToTitle() { _setup.style.display = DisplayStyle.None; _title.style.display = DisplayStyle.Flex; }

        // Boat / Lake / Graphics (menu.js boatCards, whereTiles, gfxOpts). inGame: boat live, lake and graphics reload.
        void BuildPicks(VisualElement parent, bool inGame)
        {
            var boatS = FoilLabPanel.Section(parent, "Boat");
            var boats = FoilLabPanel.Row(); boats.style.flexWrap = Wrap.Wrap; boatS.Add(boats);
            foreach (var id in BoatClasses.Ids)
            {
                var b = BoatClasses.Create(id); var bid = id;
                var card = Card("boat-" + id, () => PickBoat(bid, inGame), true);
                Style(card, s => { s.width = inGame ? 128 : 168; s.height = inGame ? 104 : 140; s.marginRight = 8; s.marginBottom = 8; });
                CardText(card, b.Name, b.Sub, inGame ? 13 : 15, 11);
                Checked(card, () => _boat == bid);
                boats.Add(card);
            }
            var fantasy = _game == "fantasy";
            var lakeS = FoilLabPanel.Section(parent, fantasy ? (inGame ? "Map · reloads" : "Map") : inGame ? "Lake · reloads" : "Lake");
            var lakes = FoilLabPanel.Row(); lakes.style.flexWrap = Wrap.Wrap; lakeS.Add(lakes);
            if (fantasy) foreach (var m in Maps)
            {
                var mm = m; bool ready = BakedMaps.Contains(m.id);
                var tile = Card("map-" + m.id, () => { if (!ready) return; if (inGame && mm.id != _map) { _map = mm.id; Go(true); } else { _map = mm.id; Refresh(); } }, ready);
                Style(tile, s => { s.width = inGame ? 128 : 200; s.height = inGame ? 84 : 112; s.marginRight = 8; s.marginBottom = 8; });
                CardText(tile, m.name, ready ? m.sub : "Not wired", inGame ? 13 : 15, 11);
                Checked(tile, () => _map == mm.id);
                lakes.Add(tile);
            }
            else foreach (var l in Lakes)
            {
                var ll = l; bool ready = Baked.Contains(l.id);
                var tile = Card("lake-" + l.id, () => { if (!ready) return; if (inGame && ll.id != _lake) { _lake = ll.id; Go(true); } else { _lake = ll.id; Refresh(); } }, ready);
                Style(tile, s => { s.width = inGame ? 128 : 200; s.height = inGame ? 84 : 112; s.marginRight = 8; s.marginBottom = 8; });
                CardText(tile, l.name, ready ? l.sub : "Phase 6", inGame ? 13 : 15, 11);
                Checked(tile, () => _lake == ll.id);
                lakes.Add(tile);
            }
            var gfxS = FoilLabPanel.Section(parent, inGame ? "Graphics · reloads" : "Graphics");
            var gfx = FoilLabPanel.Row(); gfxS.Add(gfx);
            string dev = DeviceGfx();
            foreach (var g in Gfx)
            {
                var gg = g;
                var opt = new Button(() => { if (inGame) { if (gg.id != _gfx) { _gfx = gg.id; Go(true); } } else { _gfx = gg.id; Refresh(); } });
                Style(opt, s => { s.flexGrow = 1; s.flexBasis = 0; s.alignItems = Align.FlexStart; s.backgroundColor = new Color(1, 1, 1, 0.06f); s.SetRadius(14); s.SetPadding(12, 14); s.marginRight = 8; s.SetBorder(1); });
                var name = FoilLabPanel.Text(g.name + (g.id == dev ? "   <color=#5CC7ED><i>Best here</i></color>" : ""), 15, FoilLabPanel.Ink); name.enableRichText = true; opt.Add(name);
                var sub = FoilLabPanel.Text(g.sub, 12, FoilLabPanel.Dim); sub.style.whiteSpace = WhiteSpace.Normal; opt.Add(sub);
                Checked(opt, () => _gfx == gg.id);
                gfx.Add(opt);
            }
        }

        void PickBoat(string id, bool inGame)
        {
            _boat = id;
            if (inGame)
            {
                if (runner != null && runner.Sim != null && runner.Sim.Boat.Id != id) runner.SetBoatClass(id);
                FoilLabLaunch.Boat = id;
                PlayerPrefs.SetString(Store + "boat", id); PlayerPrefs.Save();
            }
            Refresh();
        }

        // ---- in game (menu.js boot / inGameMenu)
        void Boot()
        {
            if (runner != null && runner.Sim != null && FoilLabLaunch.InGame && runner.Sim.Boat.Id != _boat) runner.SetBoatClass(_boat);
            _gear = FoilLabPanel.Btn("⚙  Menu", () => SetOpen(_sheet == null || _sheet.style.display == DisplayStyle.None));
            _gear.tooltip = "Menu: boat, location, graphics (M)";
            Style(_gear, s => { s.position = Position.Absolute; s.left = 16; s.top = 16; s.backgroundColor = FoilLabPanel.Glass; s.SetRadius(12); s.SetPadding(8, 14); s.fontSize = 14; });
            _root.Add(_gear);
        }

        void SetOpen(bool open)
        {
            if (_sheet != null && (_sheet.style.display == DisplayStyle.Flex) == open) return;
            if (open)
            {
                if (_sheet != null) _root.Remove(_sheet);
                _refresh.Clear();
                var b = runner != null && runner.Sim != null ? runner.Sim.Boat.Id : _boat; _boat = b;
                _sheet = new VisualElement();
                Style(_sheet, s => { s.position = Position.Absolute; s.left = 0; s.right = 0; s.top = 0; s.bottom = 0; s.flexDirection = FlexDirection.Row; });
                var scrim = new VisualElement(); scrim.style.flexGrow = 1; scrim.style.backgroundColor = new Color(0, 0, 0, 0.35f);
                scrim.RegisterCallback<ClickEvent>(_ => SetOpen(false));
                var aside = new VisualElement();
                Style(aside, s => { s.width = 440; s.maxWidth = new Length(100, LengthUnit.Percent); s.backgroundColor = new Color(0.04f, 0.07f, 0.11f, 0.94f); s.SetPadding(16, 18); });
                _sheet.Add(aside); _sheet.Add(scrim);
                var bar = FoilLabPanel.Row(); bar.style.justifyContent = Justify.SpaceBetween; bar.style.alignItems = Align.Center; aside.Add(bar);
                var heads = new VisualElement(); bar.Add(heads);
                heads.Add(FoilLabPanel.Text("LAKE SIM", 11, FoilLabPanel.Dim));
                heads.Add(FoilLabPanel.Text("Menu", 22, FoilLabPanel.Ink));
                var close = FoilLabPanel.Btn("✕", () => SetOpen(false)); close.tooltip = "Close the menu"; bar.Add(close);
                var scroll = new ScrollView(); scroll.style.flexGrow = 1; aside.Add(scroll);
                BuildPicks(scroll, true);
                var rows = FoilLabPanel.Section(scroll, " ");
                rows.Add(Row("⚙  Fine-tune graphics", () => { SetOpen(false); if (graphics != null) graphics.Open = true; }));
                rows.Add(Row("⌂  Back to title", () => Go(false)));
                _root.Add(_sheet);
                Refresh();
            }
            else _sheet.style.display = DisplayStyle.None;
            if (open) _sheet.style.display = DisplayStyle.Flex;
        }

        void Update()
        {
            if (FoilLabInput.Pressed(FoilLabInput.K.Esc))
            {
                if (_sheet != null && _sheet.style.display == DisplayStyle.Flex) SetOpen(false);
                else if (_setup != null && _setup.style.display == DisplayStyle.Flex) BackToTitle();
            }
            else if (_gear != null && FoilLabInput.Pressed(FoilLabInput.K.M)) SetOpen(_sheet == null || _sheet.style.display == DisplayStyle.None);
        }

        // ---- builders
        void SetPanelVisible(bool on) { if (panel != null) { var d = panel.GetComponent<UIDocument>(); if (d != null) d.rootVisualElement.style.display = on ? DisplayStyle.Flex : DisplayStyle.None; } }
        static void Style(VisualElement e, Action<IStyle> f) => f(e.style);
        static string MapName(string id) { foreach (var m in Maps) if (m.id == id) return m.name; return id ?? ""; }
        static string LakeName(string id) { foreach (var l in Lakes) if (l.id == id) return l.name.Replace("Lake ", ""); return id; }
        static string GfxName(string id) => id == "mobile" ? "Lite" : "Firewatch";
        static VisualElement MakeScreen()
        {
            var s = new VisualElement();
            Style(s, st => { st.position = Position.Absolute; st.left = 0; st.right = 0; st.top = 0; st.bottom = 0; st.flexDirection = FlexDirection.Column; st.backgroundColor = new Color(0.03f, 0.06f, 0.1f, 1f); });
            return s;
        }
        static Button Card(string img, Action click, bool enabled)
        {
            var c = new Button(click) { text = "" };
            Style(c, s => { s.overflow = Overflow.Hidden; s.SetRadius(14); s.SetBorder(1); s.SetPadding(0, 0); s.backgroundColor = new Color(0.06f, 0.1f, 0.15f); s.justifyContent = Justify.FlexEnd; s.marginLeft = 0; });
            var tex = Resources.Load<Texture2D>("FoilLabMenu/" + img);
            if (tex != null) { c.style.backgroundImage = new StyleBackground(tex); c.style.backgroundSize = new BackgroundSize(BackgroundSizeType.Cover); }
            if (!enabled) { c.SetEnabled(false); c.style.opacity = 0.5f; }
            return c;
        }
        static VisualElement CardText(VisualElement card, string name, string sub, int nameSize, int subSize)
        {
            var t = new VisualElement();
            Style(t, s => { s.backgroundColor = new Color(0.01f, 0.02f, 0.05f, 0.72f); s.SetPadding(8, 12); });
            var n = FoilLabPanel.Text(name, nameSize, FoilLabPanel.Ink); n.style.unityFontStyleAndWeight = FontStyle.Bold; n.style.whiteSpace = WhiteSpace.Normal; t.Add(n);
            var su = FoilLabPanel.Text(sub, subSize, FoilLabPanel.Dim); su.style.whiteSpace = WhiteSpace.Normal; t.Add(su);
            card.Add(t);
            return t;
        }
        void Checked(VisualElement e, Func<bool> on) => _refresh.Add(() =>
        {
            var c = on() ? FoilLabPanel.Accent : new Color(1, 1, 1, 0.12f);
            e.style.borderTopColor = c; e.style.borderBottomColor = c; e.style.borderLeftColor = c; e.style.borderRightColor = c;
            float w = on() ? 2 : 1; e.style.SetBorder(w);
        });
        static Button Row(string label, Action click)
        {
            var b = FoilLabPanel.Btn(label, click);
            Style(b, s => { s.unityTextAlign = TextAnchor.MiddleLeft; s.SetPadding(12, 14); s.marginBottom = 6; s.fontSize = 14; });
            return b;
        }
        void Refresh() { foreach (var r in _refresh) r(); }
    }
}
