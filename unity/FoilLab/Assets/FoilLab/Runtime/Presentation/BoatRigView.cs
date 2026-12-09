// BoatRigView.cs — the Hobie's standing rigging, sheets and tiller gear on screen (phase 6b-2): HobieRig's rods (shrouds, adjusters,
// forestay, jib halyard, the four mainsheet rods, the jib sheet, the tiller bar) as stretched cylinders between their two ends, and
// its fittings (hounds ring, mast cap, clew block, traveller car and block, jib clew ring, fairlead, tiller joint). Driven each
// frame from the sim's output through HobieSails -> HobieRig (replayed against boat.js by BoatSailsParityTests). Put it on the
// same GameObject as BoatSailsView; it shares that view's sail state. Hobie class only.
// Also the three telltales, the windex (turned to the apparent wind; its meshes are BoatBakeView's) and the crew (HobieCrew via BoatCrewDraw) with the parts it drives
// (sheet tail, tiller extension and knob, trapeze wires). The trapeze rings are balls, not boat.js's 3 cm tori;
// materials are FoilLab/BoatLit with boat.js's colour, roughness and metalness (no waterline / bounce patches).
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class BoatRigView : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] Shader boatShader;

        Transform _root;
        HobieRig _rig;
        HobieCrew _crewSim = new HobieCrew();
        BoatCrewDraw _crewDraw;
        readonly List<Material> _mats = new List<Material>();
        Mesh _cyl;
        // rods by name, fittings by name
        readonly Dictionary<string, Transform> _rods = new Dictionary<string, Transform>(), _fit = new Dictionary<string, Transform>();

        public bool ReplacesDebugCrew => Active;
        public bool Active => _root != null && _root.gameObject.activeSelf;

        void OnEnable() { if (runner != null) runner.Rebuilt += Refresh; }
        void OnDisable() { if (runner != null) runner.Rebuilt -= Refresh; }
        void Awake() { Build(); }
        void Start() { Refresh(); }
        void OnDestroy() { foreach (var m in _mats) if (m != null) Destroy(m); if (_cyl != null) Destroy(_cyl); _crewDraw?.Destroy(); }

        void Refresh()
        {
            bool hobie = runner != null && runner.Sim != null && runner.Sim.Boat.Id == "hobie";
            if (_root != null) _root.gameObject.SetActive(hobie);
            _crewSim = new HobieCrew();   // a new sim: the crew snaps to its pose
        }

        static Color Hex(int rgb) => ((Color)new Color32((byte)(rgb >> 16 & 255), (byte)(rgb >> 8 & 255), (byte)(rgb & 255), 255)).linear;

        Material Mat(Shader sh, int hex, float rough, float metal)
        {
            var c = Hex(hex);
            var m = new Material(sh) { name = "boat rig " + hex.ToString("x6") };
            m.SetVector("_BaseColor", new Vector4(c.r, c.g, c.b, 1)); m.SetFloat("_Roughness", rough); m.SetFloat("_Metalness", metal); m.SetFloat("_EnvIntensity", 1);
            _mats.Add(m); return m;
        }

        /// <summary>A closed 8-sided cylinder along +y from 0 to 1, radius 1 (boat.js's unit rod).</summary>
        static Mesh UnitCylinder()
        {
            const int N = 8; var v = new List<Vector3>(); var n = new List<Vector3>(); var t = new List<int>();
            for (int i = 0; i < N; i++)
            {
                float a = 2 * Mathf.PI * i / N, c = Mathf.Cos(a), s = Mathf.Sin(a);
                v.Add(new Vector3(c, 0, s)); v.Add(new Vector3(c, 1, s)); n.Add(new Vector3(c, 0, s)); n.Add(new Vector3(c, 0, s));
            }
            for (int i = 0; i < N; i++) { int a = 2 * i, b = 2 * ((i + 1) % N); t.AddRange(new[] { a, b, a + 1, b, b + 1, a + 1 }); }
            int cb = v.Count; v.Add(Vector3.zero); n.Add(Vector3.down); v.Add(Vector3.up); n.Add(Vector3.up);
            // caps use their own ring copies so the cap normals are flat
            int r0 = v.Count; for (int i = 0; i < N; i++) { float a = 2 * Mathf.PI * i / N; v.Add(new Vector3(Mathf.Cos(a), 0, Mathf.Sin(a))); n.Add(Vector3.down); }
            int r1 = v.Count; for (int i = 0; i < N; i++) { float a = 2 * Mathf.PI * i / N; v.Add(new Vector3(Mathf.Cos(a), 1, Mathf.Sin(a))); n.Add(Vector3.up); }
            for (int i = 0; i < N; i++) { int j = (i + 1) % N; t.AddRange(new[] { cb, r0 + j, r0 + i }); t.AddRange(new[] { cb + 1, r1 + i, r1 + j }); }
            var m = new Mesh { name = "unit rod" }; m.SetVertices(v); m.SetNormals(n); m.SetTriangles(t, 0); m.RecalculateBounds();
            return m;
        }

        GameObject Prim(PrimitiveType type, string name, Material mat)
        {
            var go = GameObject.CreatePrimitive(type); Destroy(go.GetComponent<Collider>());
            go.name = name; go.transform.SetParent(_root, false);
            var mr = go.GetComponent<MeshRenderer>(); mr.sharedMaterial = mat; mr.shadowCastingMode = ShadowCastingMode.Off; mr.receiveShadows = true;
            return go;
        }

        void Build()
        {
            var sh = boatShader != null ? boatShader : Shader.Find("FoilLab/BoatLit");
            _root = new GameObject("BoatRig").transform; _root.SetParent(transform, false);
            _cyl = UnitCylinder(); _rig = new HobieRig();
            var wire = Mat(sh, 0x374151, 0.3f, 0.85f); var fitting = Mat(sh, 0x2a2f35, 0.45f, 0.45f); var light = Mat(sh, 0x8a939c, 0.35f, 0.8f);
            var cross = Mat(sh, 0x6b7280, 0.3f, 0.8f); var rope = Mat(sh, 0xd9d4c6, 0.85f, 0f);
            void Rod(string n, Material m) { var go = new GameObject(n); go.transform.SetParent(_root, false); go.AddComponent<MeshFilter>().sharedMesh = _cyl; var mr = go.AddComponent<MeshRenderer>(); mr.sharedMaterial = m; mr.shadowCastingMode = ShadowCastingMode.Off; _rods[n] = go.transform; }
            foreach (var n in new[] { "shroudS", "shroudP", "forestay", "jibHalyard" }) Rod(n, wire);
            foreach (var n in new[] { "adjS", "adjP" }) Rod(n, fitting);
            var tell = Mat(sh, 0xd63a2f, 0.7f, 0f);
            foreach (var n in new[] { "tell0", "tell1", "tell2" }) Rod(n, tell);
            foreach (var n in new[] { "sheet0", "sheet1", "sheet2", "sheet3", "jibSheet1", "jibSheet2" }) Rod(n, rope);
            Rod("tillerBar", cross);
            foreach (var n in new[] { "trapW0", "trapW1" }) Rod(n, wire);
            Rod("extension", fitting); Rod("sheetTail", rope);
            // fittings (boat.js's primitive sizes)
            _fit["houndsRing"] = Prim(PrimitiveType.Cylinder, "houndsRing", fitting).transform; _fit["houndsRing"].localScale = new Vector3(0.084f, 0.03f, 0.084f);   // r .042, h .06
            _fit["mastCap"] = Prim(PrimitiveType.Cube, "mastCap", fitting).transform; _fit["mastCap"].localScale = new Vector3(0.12f, 0.05f, 0.05f);
            _fit["clewBlock"] = Prim(PrimitiveType.Sphere, "clewBlock", fitting).transform; _fit["clewBlock"].localScale = Vector3.one * 0.06f;
            _fit["travCar"] = Prim(PrimitiveType.Cube, "travCar", fitting).transform; _fit["travCar"].localScale = new Vector3(0.07f, 0.035f, 0.08f);
            _fit["travBlock"] = Prim(PrimitiveType.Sphere, "travBlock", fitting).transform; _fit["travBlock"].localScale = Vector3.one * 0.064f;
            _fit["jibClewRing"] = Prim(PrimitiveType.Sphere, "jibClewRing", light).transform; _fit["jibClewRing"].localScale = Vector3.one * 0.036f;
            _fit["jibFairlead"] = Prim(PrimitiveType.Sphere, "jibFairlead", fitting).transform; _fit["jibFairlead"].localScale = Vector3.one * 0.044f;
            _fit["tillerUJ"] = Prim(PrimitiveType.Sphere, "tillerUJ", fitting).transform; _fit["tillerUJ"].localScale = Vector3.one * 0.04f;
            _fit["extKnob"] = Prim(PrimitiveType.Sphere, "extKnob", fitting).transform; _fit["extKnob"].localScale = Vector3.one * 0.036f;                 // boat.js SphereGeometry(0.018)
            foreach (var n in new[] { "trapR0", "trapR1" }) { _fit[n] = Prim(PrimitiveType.Sphere, n, light).transform; _fit[n].localScale = Vector3.one * 0.04f; }   // boat.js has a 3 cm torus; a ball stands in
            _crewDraw = new BoatCrewDraw(_root, sh, _cyl);
        }

        void PutRod(string n, in Rod r)
        {
            var t = _rods[n]; t.gameObject.SetActive(r.Visible);
            if (!r.Visible) return;
            var a = new Vector3((float)r.Ax, (float)r.Ay, -(float)r.Az); var b = new Vector3((float)r.Bx, (float)r.By, -(float)r.Bz);
            var d = b - a; float len = d.magnitude;
            t.localPosition = a; t.localRotation = Quaternion.FromToRotation(Vector3.up, d / len);
            t.localScale = new Vector3((float)r.Radius, len, (float)r.Radius);
        }

        static Vector3 P((double x, double y, double z) p) => new Vector3((float)p.x, (float)p.y, -(float)p.z);

        void LateUpdate()
        {
            if (runner == null || runner.Sim == null || _root == null || !_root.gameObject.activeSelf) return;
            var sv = GetComponent<BoatSailsView>();
            var sails = sv != null ? sv.Sails : null;
            if (sails == null) return;
            runner.GetInterpolatedPose(out var pos, out var rot);
            _root.SetPositionAndRotation(pos, rot);
            var o = runner.Sim.Out;
            _crewSim.Update(o.CrewMode == CrewMode.Trapeze ? 2 : o.CrewMode == CrewMode.Hike ? 1 : 0, o.CrewSide, o.CrewX, o.CrewLever, Time.deltaTime);
            _rig.Update(sails, System.Math.Max(-0.6, System.Math.Min(0.6, -o.RudderDeg * System.Math.PI / 180)), o.Awa, _crewSim);
            _crewDraw.Apply(_crewSim);
            PutRod("trapW0", _rig.TrapWire[0]); PutRod("trapW1", _rig.TrapWire[1]); PutRod("extension", _rig.Extension); PutRod("sheetTail", _rig.SheetTail);
            _fit["extKnob"].localPosition = P(_rig.ExtKnob); _fit["trapR0"].localPosition = P(_rig.TrapRing[0]); _fit["trapR1"].localPosition = P(_rig.TrapRing[1]);
            PutRod("shroudS", _rig.ShroudS); PutRod("shroudP", _rig.ShroudP); PutRod("adjS", _rig.AdjusterS); PutRod("adjP", _rig.AdjusterP);
            PutRod("forestay", _rig.Forestay); PutRod("jibHalyard", _rig.JibHalyard); PutRod("tillerBar", _rig.TillerBar);
            PutRod("sheet0", _rig.Sheet0); PutRod("sheet1", _rig.Sheet1); PutRod("sheet2", _rig.Sheet2); PutRod("sheet3", _rig.Sheet3);
            for (int i = 0; i < 3; i++) PutRod("tell" + i, _rig.Telltales[i]);
            var wx = GetComponent<BoatBakeView>()?.Windex;
            if (wx != null) { wx.localPosition = P(_rig.Windex); wx.localRotation = SimToUnity.YawLocal(_rig.WindexYaw); }   // boat.js: windex.rotation.y = -awaLocal
            PutRod("jibSheet1", _rig.JibSheet1); PutRod("jibSheet2", _rig.JibSheet2);
            _fit["houndsRing"].localPosition = P(_rig.Hounds);
            _fit["mastCap"].localPosition = P(_rig.MastCap); _fit["mastCap"].localRotation = SimToUnity.YawLocal(_rig.MastCapYaw);
            _fit["clewBlock"].localPosition = P(_rig.ClewBlock); _fit["travCar"].localPosition = P(_rig.TravCar); _fit["travBlock"].localPosition = P(_rig.TravBlock);
            _fit["jibClewRing"].localPosition = P(_rig.JibClewRing); _fit["jibFairlead"].localPosition = P(_rig.JibFairlead); _fit["tillerUJ"].localPosition = P(_rig.TillerUJ);
            // rudder yaw is the pivots' (BoatBakeView); the tiller bar above already follows it
        }
    }
}
