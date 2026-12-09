// ClassBoatView.cs — the class boats' own models (phase 7a): classBoats.js's hobie16, nacra17, ilca, 49er, skiff18, imoca, ac75, ac50 and
// jclass, baked by unity/tools/extract_class_boats.mjs as a node tree (meshes hang off the nodes that move) with a track per moving node:
// the node's matrix relative to its animated parent sampled from the real update(S) at each driver value (A mainAngle, J jibAngle,
// R rudder, M crew mode, D crew side). The view poses its root from the runner, picks the track samples from the sim's output and
// plays them: A / J / R interpolate between samples (slerp, except where the sail's z-scale flips sign: nearest), M picks, D blends the
// +1 and -1 samples by the model's smoothed side (time constant `tau`, measured from boat.js). Not for the Hobie 14 (BoatBakeView).
// Differences from classBoats.js: materials are FoilLab/BoatLit from the bake (no refraction pass, no nets' transparency), no first-person
// helm hide, AC foil flaps and the J-class / IMOCA extras that update(S) drives beyond the five drivers above stay at their rest pose.
using System;
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class ClassBoatView : MonoBehaviour
    {
        [Tooltip("Data/Baked/boat/class-<id>.bytes for each class (unity/tools/extract_class_boats.mjs); matched by file name")] [SerializeField] TextAsset[] bakes;
        [SerializeField] SimRunner runner;
        [SerializeField] Shader boatShader;

        [Serializable] sealed class NodeInfo { public string name; public int parent; public float[] rest; }
        [Serializable] sealed class TrackInfo { public int node; public string driver; public float[] xs; public float[][] ms; }
        [Serializable] sealed class Root { public NodeInfo[] nodes; public TrackInfo[] tracks; public float tau; }
        [Serializable] sealed class Extra { public int node; }

        struct Trs { public Vector3 p; public Quaternion q; public Vector3 s; }
        sealed class Track { public char Driver; public float[] Xs; public Trs[] S; }
        sealed class Model
        {
            public Transform Root; public Transform[] Nodes; public Trs[] Rest; public List<(int node, Track t)> Tracks = new List<(int, Track)>(); public float Tau;
            public float Side = 1; public bool Init;
        }

        readonly Dictionary<string, Model> _models = new Dictionary<string, Model>();
        readonly List<Mesh> _meshes = new List<Mesh>(); readonly List<Material> _mats = new List<Material>();
        Transform _root; Model _active; string _activeId;

        /// <summary>True while a class boat's own model is shown (BoatDebugView hides its stand-in then).</summary>
        public bool ReplacesDebug => _active != null;

        /// <summary>The shown class model's root (null when none): GlbBoatView hangs the glb hull on it.</summary>
        public Transform ActiveRoot => _active?.Root;

        /// <summary>Hide the model's meshes with these names (none given: the ones named hull*), as attachClassHulls does for a glb hull.</summary>
        public void HideMeshes(string[] names)
        {
            if (_active == null) return;
            foreach (var r in _active.Root.GetComponentsInChildren<MeshRenderer>(true))
            {
                bool inGlb = false; for (var t = r.transform.parent; t != null && t != _active.Root; t = t.parent) if (t.name.StartsWith("glb-")) inGlb = true;
                if (inGlb) continue;
                if (names != null && names.Length > 0 ? Array.IndexOf(names, r.gameObject.name) >= 0 : r.gameObject.name.StartsWith("hull")) r.enabled = false;
            }
        }

        void OnEnable() { if (runner != null) runner.Rebuilt += Refresh; }
        void OnDisable() { if (runner != null) runner.Rebuilt -= Refresh; }
        void Awake() { Build(); }
        void Start() { Refresh(); }
        void OnDestroy() { foreach (var m in _meshes) if (m != null) Destroy(m); foreach (var m in _mats) if (m != null) Destroy(m); }

        static Trs Decompose(float[] e)
        {
            // three's column-major elements -> Unity local matrix: conjugate by the z mirror (F M F)
            float M(int r, int c) { float v = e[c * 4 + r]; if (r == 2) v = -v; if (c == 2) v = -v; return v; }
            var c0 = new Vector3(M(0, 0), M(1, 0), M(2, 0)); var c1 = new Vector3(M(0, 1), M(1, 1), M(2, 1)); var c2 = new Vector3(M(0, 2), M(1, 2), M(2, 2));
            float sx = c0.magnitude, sy = c1.magnitude, sz = c2.magnitude;
            if (Vector3.Dot(Vector3.Cross(c0, c1), c2) < 0) sz = -sz;   // a mirrored node (sail.scale.z = -1): the flip rides on z
            var r2 = c2 / sz;
            var q = Quaternion.LookRotation(r2, c1 / Mathf.Max(sy, 1e-9f));
            return new Trs { p = new Vector3(M(0, 3), M(1, 3), M(2, 3)), q = q, s = new Vector3(sx, sy, sz) };
        }

        void Build()
        {
            if (bakes == null || bakes.Length == 0) return;
            var shader = boatShader != null ? boatShader : Shader.Find("FoilLab/BoatLit");
            _root = new GameObject("ClassBoat").transform; _root.SetParent(transform, false);
            foreach (var ta in bakes)
            {
                if (ta == null || !ta.name.StartsWith("class-")) continue;
                string id = ta.name.Substring(6);
                var B = TerrainBake.Read(ta.bytes, j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
                var info = Newtonsoft.Json.JsonConvert.DeserializeObject<Root>(B.Root);
                var m = new Model { Tau = Mathf.Max(info.tau, 0.05f), Nodes = new Transform[info.nodes.Length], Rest = new Trs[info.nodes.Length] };
                m.Root = new GameObject(id).transform; m.Root.SetParent(_root, false);
                for (int i = 0; i < info.nodes.Length; i++)
                {
                    var n = info.nodes[i]; var go = new GameObject(i == 0 ? "root" : n.name);
                    go.transform.SetParent(i == 0 ? m.Root : m.Nodes[n.parent], false);
                    m.Nodes[i] = go.transform; m.Rest[i] = Decompose(n.rest);
                }
                foreach (var t in info.tracks)
                {
                    var tr = new Track { Driver = t.driver[0], Xs = t.xs, S = new Trs[t.ms.Length] };
                    for (int k = 0; k < t.ms.Length; k++) tr.S[k] = Decompose(t.ms[k]);
                    m.Tracks.Add((t.node, tr));
                }
                var mats = new Material[B.Materials.Count];
                foreach (var e in B.Meshes)
                {
                    var ex = JsonUtility.FromJson<Extra>(e.Extra);
                    var go = new GameObject(e.Name); go.transform.SetParent(m.Nodes[ex != null ? ex.node : 0], false);
                    go.AddComponent<MeshFilter>().sharedMesh = BoatBakeView.BuildMesh(e, _meshes);
                    var mr = go.AddComponent<MeshRenderer>();
                    mr.sharedMaterial = mats[e.Material] ?? (mats[e.Material] = BoatBakeView.Mat(shader, B.Materials[e.Material], _mats));
                    mr.shadowCastingMode = (e.Flags & TerrainBake.Flags.CastShadow) != 0 ? ShadowCastingMode.On : ShadowCastingMode.Off;
                    mr.receiveShadows = (e.Flags & TerrainBake.Flags.ReceiveShadow) != 0;
                }
                for (int i = 0; i < m.Nodes.Length; i++) Put(m.Nodes[i], m.Rest[i]);
                m.Root.gameObject.SetActive(false);
                _models[id] = m;
            }
        }

        static void Put(Transform t, in Trs x) { t.localPosition = x.p; t.localRotation = x.q; t.localScale = x.s; }

        void Refresh()
        {
            string id = runner != null && runner.Sim != null ? runner.Sim.Boat.Id : null;
            foreach (var kv in _models) kv.Value.Root.gameObject.SetActive(false);
            _active = id != null && _models.TryGetValue(id, out var m) ? m : null; _activeId = id;
            if (_active != null) { _active.Root.gameObject.SetActive(true); _active.Init = false; }
            var dbg = GetComponent<BoatDebugView>(); if (dbg != null) dbg.RebuildIfNeeded();
        }

        static Trs Sample(Track t, float x)
        {
            var xs = t.Xs; int n = xs.Length;
            if (t.Driver == 'M') return t.S[Mathf.Clamp(Mathf.RoundToInt(x), 0, n - 1)];
            int lo = 0; bool asc = xs[n - 1] > xs[0];
            if (!asc) return t.S[x >= 0 ? 0 : n - 1];
            if (x <= xs[0]) return t.S[0]; if (x >= xs[n - 1]) return t.S[n - 1];
            while (lo < n - 2 && xs[lo + 1] < x) lo++;
            var a = t.S[lo]; var b = t.S[lo + 1];
            if (Mathf.Sign(a.s.z) != Mathf.Sign(b.s.z) || Mathf.Sign(a.s.x) != Mathf.Sign(b.s.x)) return x - xs[lo] < xs[lo + 1] - x ? a : b;   // a flip: nearest
            float u = (x - xs[lo]) / (xs[lo + 1] - xs[lo]);
            return new Trs { p = Vector3.Lerp(a.p, b.p, u), q = Quaternion.Slerp(a.q, b.q, u), s = Vector3.Lerp(a.s, b.s, u) };
        }

        void LateUpdate()
        {
            if (_active == null || runner == null || runner.Sim == null) return;
            var m = _active; var o = runner.Sim.Out;
            runner.GetInterpolatedPose(out var pos, out var rot); m.Root.SetPositionAndRotation(pos, rot);
            float side = o.CrewSide < 0 ? -1 : 1;
            m.Side = m.Init ? m.Side + (side - m.Side) * (1 - Mathf.Exp(-Time.deltaTime / m.Tau)) : side; m.Init = true;
            float rud = Mathf.Clamp((float)(-o.RudderDeg * Math.PI / 180), -0.6f, 0.6f);
            int mode = o.CrewMode == CrewMode.Trapeze ? 2 : o.CrewMode == CrewMode.Hike ? 1 : 0;
            // each moving node: its track's sample (a node has one driver, see extract_class_boats.mjs)
            foreach (var (node, t) in m.Tracks)
            {
                Trs x;
                switch (t.Driver)
                {
                    case 'A': x = Sample(t, (float)o.MainAngle); break;
                    case 'J': x = Sample(t, (float)o.JibAngle); break;
                    case 'R': x = Sample(t, rud); break;
                    case 'M': x = Sample(t, mode); break;
                    default:   // D: samples at side +1 and -1, blended by the smoothed side (scale / position are affine in it, boat.js)
                    {
                        float u = (1 - m.Side) * 0.5f; var a = t.S[0]; var b = t.S[1];
                        x = new Trs { p = Vector3.Lerp(a.p, b.p, u), q = Quaternion.Slerp(a.q, b.q, u), s = Vector3.Lerp(a.s, b.s, u) }; break;
                    }
                }
                Put(m.Nodes[node], x);
            }
        }
    }
}
