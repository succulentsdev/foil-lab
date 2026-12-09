// BoatSailsView.cs — the Hobie's mast, mainsail and jib on screen (phase 6b-1): HobieSails (boat.js's sail dynamics and surfaces,
// replayed against boat.js by BoatSailsParityTests) driven each frame from the sim's output, uploaded to dynamic meshes
// (z mirrored, winding reversed, as SimToUnity does for every boat-frame mesh). The mainsail's five colour bands are
// submeshes (boat.js's geometry groups), the mast and the jib one mesh each. Hobie class only; BoatDebugView leaves its stand-in
// mast and sails out while this is shown.
// The cloth is FoilLab/BoatSail (phase 6c): seams, tapes, weave, back-lit transmission and breathing, driven by HobieSails' pressure / flutter
// and the jib's furl. Also the battens and the jib's furled roll. Differences: no shadow normal offset toward the light.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using FoilLab.Sim;

namespace FoilLab
{
    public sealed class BoatSailsView : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] Shader boatShader;

        HobieSails _sails;
        /// <summary>The sail state BoatRigView reads (null until the Hobie is the sim's class).</summary>
        public HobieSails Sails => _sails;
        Transform _root;
        Mesh _mast, _main, _jib, _batten, _roll;
        Material[] _mainMats; Material _jibMat;   // the cloth materials (BoatSail): the per-frame motion inputs go here
        GameObject _jibGo;
        Vector3[] _mastV, _mastN, _mainV, _mainN, _jibV, _jibN, _battenV, _battenN, _rollV, _rollN;
        readonly System.Collections.Generic.List<Material> _mats = new System.Collections.Generic.List<Material>();

        /// <summary>True while these meshes stand in for BoatDebugView's mast and sails.</summary>
        public bool ReplacesDebugRig => _root != null && _root.gameObject.activeSelf;

        void OnEnable() { if (runner != null) runner.Rebuilt += Refresh; }
        void OnDisable() { if (runner != null) runner.Rebuilt -= Refresh; }
        void Awake() { Build(); }
        void Start() { Refresh(); }

        void OnDestroy()
        {
            foreach (var m in new[] { _mast, _main, _jib, _batten, _roll }) if (m != null) Destroy(m);
            foreach (var m in _mats) if (m != null) Destroy(m);
            foreach (var m in _own) if (m != null) Destroy(m);
        }

        void Refresh()
        {
            bool hobie = runner != null && runner.Sim != null && runner.Sim.Boat.Id == "hobie";
            if (_root != null) _root.gameObject.SetActive(hobie);
            if (hobie) { _sails = new HobieSails(); _rollTris = false; Feed(0, true); }   // a fresh sail state: boat.js's first update snaps (dt 0)
            var dbg = GetComponent<BoatDebugView>();
            if (dbg != null) dbg.RebuildIfNeeded();
        }

        static Color Hex(int rgb) => ((Color)new Color32((byte)(rgb >> 16 & 255), (byte)(rgb >> 8 & 255), (byte)(rgb & 255), 255)).linear;

        Material Mat(Shader sh, Color linear, float rough, float metal, bool twoSided)
        {
            var m = new Material(sh) { name = "boat sail part" };
            m.SetVector("_BaseColor", new Vector4(linear.r, linear.g, linear.b, 1));
            m.SetFloat("_Roughness", rough); m.SetFloat("_Metalness", metal); m.SetFloat("_EnvIntensity", 1);
            m.SetFloat("_Cull", twoSided ? (float)CullMode.Off : (float)CullMode.Back);
            _mats.Add(m); return m;
        }

        void Build()
        {
            var sh = boatShader != null ? boatShader : Shader.Find("FoilLab/BoatLit");
            var s = new HobieSails();
            _root = new GameObject("BoatSails").transform; _root.SetParent(transform, false);

            _mast = Dyn("mast", s.MastPos.Length / 3, s.MastIndex, out _mastV, out _mastN);
            Part("mast", _mast, Mat(sh, Hex(0x1f2937), 0.35f, 0.6f, false));

            _main = Dyn("mainsail", s.MainPos.Length / 3, null, out _mainV, out _mainN);
            _main.subMeshCount = s.MainBands.Length;
            var mats = new Material[s.MainBands.Length];
            int[] bandHex = { 0x2b4c9b, 0xd63a2f, 0xf08a00, 0xf2c200, 0x2b4c9b };   // RIG.stripes by `from`, foot first
            for (int b = 0; b < s.MainBands.Length; b++)
            {
                var (start, count, _, _) = s.MainBands[b];
                var tri = new int[count]; System.Array.Copy(s.MainIndex, start, tri, 0, count);
                SimToUnity.FlipWinding(tri);
                _main.SetTriangles(tri, b);
                mats[b] = SailMat(Hex(bandHex[b]), s.MainBands[b].Item3, s.MainBands[b].Item4, HobieSails.MainLuffH, 0.03f, 0f);   // RIG.cloth.seamSlopeMain
            }
            _mainMats = mats; SetCoords(_main, s.MainCoord);
            var mgo = Part("mainsail", _main, mats[0]); mgo.GetComponent<MeshRenderer>().sharedMaterials = mats;

            _jib = Dyn("jib", s.JibPos.Length / 3, s.JibIndex, out _jibV, out _jibN);
            _jibMat = SailMat(Hex(0xf2c200), 0, 1, (float)HobieSails.JibLuffL, 0.04f, 1.9f);   // RIG.cloth.seamSlopeJib; boat.js's jib phase 1.9
            _jibGo = Part("jib", _jib, _jibMat); SetCoords(_jib, s.JibCoord);

            _batten = Dyn("battens", s.BattenPos.Length / 3, s.BattenIndex, out _battenV, out _battenN);
            Part("battens", _batten, Mat(sh, Hex(0x1b2027), 0.7f, 0f, true)).GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;

            _roll = Dyn("jibRoll", s.RollPos.Length / 3, null, out _rollV, out _rollN);
            var rc = new Color[_rollV.Length]; for (int i = 0; i < rc.Length; i++) rc[i] = new Color(s.RollColor[i * 3], s.RollColor[i * 3 + 1], s.RollColor[i * 3 + 2], 1);
            _roll.colors = rc;
            var rm = Mat(sh, Hex(0xf2ede6), 0.7f, 0f, false); rm.SetFloat("_VertexColors", 1);   // LOOK.materials.white x the roll's own colours
            Part("jibRoll", _roll, rm);
        }

        GameObject Part(string name, Mesh mesh, Material mat)
        {
            var go = new GameObject(name); go.transform.SetParent(_root, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>(); mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.On; mr.receiveShadows = true;
            return go;
        }

        /// <summary>A dynamic mesh of n vertices (its positions come each frame); index null: the caller sets triangles.</summary>
        static Mesh Dyn(string name, int n, int[] index, out Vector3[] v, out Vector3[] nrm)
        {
            var m = new Mesh { name = name }; m.MarkDynamic();
            v = new Vector3[n]; nrm = new Vector3[n];
            m.vertices = v;
            if (index != null) { var t = (int[])index.Clone(); SimToUnity.FlipWinding(t); m.triangles = t; }
            m.bounds = new Bounds(new Vector3(0, 4, 0), new Vector3(8, 10, 8));
            return m;
        }

        void Feed(double dt, bool snap)
        {
            var o = runner.Sim.Out;
            var s = new SailInput
            {
                T = o.T, Dt = snap ? 0 : dt, CrewSide = o.CrewSide, Tws = o.Tws * 1.0, Aws = o.Aws, AwaLocal = o.Awa, HasTws = true, HasAws = true, HasJibAngle = true,
                MainAngle = o.MainAngle, JibAngle = o.JibAngle, MainLoad = o.MainLoad, MainLuff = o.MainLuff, JibLoad = o.JibLoad, JibLuff = o.JibLuff, JibFurl = o.JibFurl,
            };
            _sails.Update(s);
            Upload(_sails.MastPos, _sails.MastNormal, _mastV, _mastN, _mast);
            Upload(_sails.MainPos, _sails.MainNormal, _mainV, _mainN, _main);
            Upload(_sails.BattenPos, _sails.BattenNormal, _battenV, _battenN, _batten);
            SetRollTriangles();
            Upload(_sails.RollPos, _sails.RollNormal, _rollV, _rollN, _roll);
            DriveCloth();
            _jibGo.SetActive(_sails.JibVisible);
            if (_sails.JibVisible) Upload(_sails.JibPos, _sails.JibNormal, _jibV, _jibN, _jib);
        }

        Shader _sailShader;
        /// <summary>boat.js's makeSailMaterial: one cloth band (from..to of the luff, H m long) with its panel count (0.9 m panels), seam slope and phase.</summary>
        Material SailMat(Color linear, double from, double to, double H, float slope, float phase)
        {
            if (_sailShader == null) _sailShader = Shader.Find("FoilLab/BoatSail");
            var m = new Material(_sailShader) { name = "boat sail " + from.ToString("0.00") };
            m.SetVector("_BaseColor", new Vector4(linear.r, linear.g, linear.b, 1)); m.SetFloat("_Roughness", 0.8f); m.SetFloat("_EnvIntensity", 1);
            float panels = Mathf.Max(1, Mathf.Floor((float)((to - from) * H / 0.9) + 0.5f));   // RIG.cloth.panel, Math.round
            m.SetVector("_SailBand", new Vector4((float)from, (float)to, panels, 1));
            m.SetVector("_SailGeo", new Vector4((float)H, slope, 0.009f, 0));                  // RIG.cloth.seamHalfW
            m.SetVector("_SailTape", new Vector4(0.045f, 0.025f, 0.025f, 0));                  // tapeLuff, tapeLeech, tapeFoot
            m.SetVector("_SailMotion", new Vector4(0.5f, 0.3f, phase, 0));
            m.SetFloat("_SailTrans", 0.30f); m.SetFloat("_SailLobe", 1.6f); m.SetVector("_SailBack", new Vector4(1.35f, 2.5f, 0, 0));
            _own.Add(m); return m;
        }
        readonly List<Object> _own = new List<Object>();
        static void SetCoords(Mesh m, float[] c)
        {
            var uv = new List<Vector3>(c.Length / 3); for (int i = 0; i < c.Length; i += 3) uv.Add(new Vector3(c[i], c[i + 1], c[i + 2]));
            m.SetUVs(1, uv);
        }
        void DriveCloth()
        {
            var s = _sails; if (s == null || _mainMats == null) return;
            foreach (var m in _mainMats) { var v = m.GetVector("_SailMotion"); m.SetVector("_SailMotion", new Vector4((float)s.MainPressure, (float)s.MainFlutter, v.z, 0)); }
            var j = _jibMat.GetVector("_SailMotion"); _jibMat.SetVector("_SailMotion", new Vector4((float)s.JibPressure, (float)s.JibFlutter, j.z, 0));
            var jb = _jibMat.GetVector("_SailBand"); _jibMat.SetVector("_SailBand", new Vector4(jb.x, jb.y, jb.z, Mathf.Max((float)s.Jib.Furl, 0.05f)));   // chord scale: the furled jib's seams
        }

        bool _rollTris;
        /// <summary>The roll's winding is decided once, on HobieSails' first build: set its triangles (reversed for Unity) after that.</summary>
        void SetRollTriangles()
        {
            if (_rollTris) return;
            var t = (int[])_sails.RollIndex.Clone(); SimToUnity.FlipWinding(t); _roll.triangles = t; _rollTris = true;
        }

        static void Upload(float[] p, float[] n, Vector3[] v, Vector3[] nv, Mesh m)
        {
            for (int i = 0; i < v.Length; i++)
            {
                v[i] = new Vector3(p[i * 3], p[i * 3 + 1], -p[i * 3 + 2]);
                nv[i] = new Vector3(n[i * 3], n[i * 3 + 1], -n[i * 3 + 2]);
            }
            m.SetVertices(v); m.SetNormals(nv);
        }

        void LateUpdate()
        {
            if (runner == null || runner.Sim == null || _root == null || !_root.gameObject.activeSelf || _sails == null) return;
            runner.GetInterpolatedPose(out var pos, out var rot);
            _root.SetPositionAndRotation(pos, rot);
            if (!runner.Paused) Feed(Mathf.Min(Time.deltaTime, 0.1f), false);
        }
    }

}
