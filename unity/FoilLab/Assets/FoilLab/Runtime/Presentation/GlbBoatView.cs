// GlbBoatView.cs — the add-boat pipeline's .glb hulls standing in for a class boat's procedural hull (phase 7b), as boat.js's
// boatAssetLoader.attachClassHulls does: for the sim's class, load assets/models/boats/<slug>/model.glb, hide the class meshes the manifest
// says it replaces (none listed = the meshes named hull*), and set the glb on the class model with its origin raised to the manifest's waterline
// (BOAT_CLASSES hull.glbWaterlineY, else spec.waterlineOffsetY). The manifest is Data/Baked/boat/glb-boats.json (unity/tools/extract_boat_manifest.mjs).
// The .glb files are not baked: put assets/models/boats (copy or symlink) at Assets/StreamingAssets/boats. Loading needs the glTFast package
// (and Draco for Unity); without it this does nothing and the procedural hull stays (the web's "no manifest = nothing changes"). The glb's
// materials are swapped for FoilLab/BoatLit (base colour, texture, roughness, metalness).
// glTFast flips X to go right-handed -> left-handed, so the glb root is turned 180 degrees about y to land in the sim's mirrored-z frame (an
// assumption: check it on the first load). Not yet: the glb's foil arms / boards / rudders driven in place of the class model's drawn foils
// (classBoats.js glbFoils), the livery map, per-material overrides (entry.materials), nor the underwater tint and refraction.
using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;

namespace FoilLab
{
    public sealed class GlbBoatView : MonoBehaviour
    {
        /// <summary>Set by FoilLab.Glb (glTFast) at startup: load the .glb at an absolute path under a parent; true on success.</summary>
        public static Func<string, Transform, Task<bool>> Loader;

        [SerializeField] TextAsset manifest;   // Data/Baked/boat/glb-boats.json
        [SerializeField] SimRunner runner;
        [SerializeField] ClassBoatView classView;
        [SerializeField] Shader boatShader;
        [Tooltip("Folder under StreamingAssets holding <slug>/model.glb (the repo's assets/models/boats)")] [SerializeField] string streamingFolder = "boats";

        [Serializable] sealed class Pivot { public string name; public float[] p; }
        [Serializable] sealed class Entry { public string slug, name, classId, model; public string[] replace; public float waterlineY; public Pivot[] pivots; }
        [Serializable] sealed class Manifest { public Entry[] boats; }

        readonly Dictionary<string, GameObject> _loaded = new Dictionary<string, GameObject>();
        readonly HashSet<string> _loading = new HashSet<string>(), _failed = new HashSet<string>();
        readonly List<Material> _mats = new List<Material>();
        Manifest _man;

        void OnEnable() { if (runner != null) runner.Rebuilt += Refresh; }
        void OnDisable() { if (runner != null) runner.Rebuilt -= Refresh; }
        void Awake() { if (manifest != null) _man = JsonUtility.FromJson<Manifest>(manifest.text); }
        void Start() { Refresh(); }
        void OnDestroy() { foreach (var m in _mats) if (m != null) Destroy(m); }

        async void Refresh()
        {
            await Task.Yield();   // let ClassBoatView's own Refresh show its model first
            if (_man?.boats == null || runner == null || runner.Sim == null || classView == null) return;
            string cls = runner.Sim.Boat.Id;
            Entry e = null; foreach (var b in _man.boats) if (b.classId == cls) { e = b; break; }
            if (e == null || _loaded.ContainsKey(e.slug) || _failed.Contains(e.slug) || !_loading.Add(e.slug)) return;
            try
            {
                if (Loader == null) { Debug.Log("GlbBoatView: glTFast is not installed; keeping the procedural " + cls + " hull"); _failed.Add(e.slug); return; }
                var root = classView.ActiveRoot;
                if (root == null || root.name != cls) return;   // that class's model is not shown (no bake for it): keep the stand-in
                string path = Path.Combine(Application.streamingAssetsPath, streamingFolder, e.slug, "model.glb");
                var holder = new GameObject("glb-" + e.slug); holder.transform.SetParent(root, false);
                holder.SetActive(false);
                if (!await Loader(path, holder.transform)) { Debug.LogWarning("GlbBoatView: could not load " + path); Destroy(holder); _failed.Add(e.slug); return; }
                if (this == null) return;
                classView.HideMeshes(e.replace);   // before the glb joins the model
                holder.transform.localPosition = new Vector3(0, e.waterlineY, 0);   // class frame: keel line at y 0, the glb's waterline at its y 0
                holder.transform.localRotation = Quaternion.Euler(0, 180, 0);
                SwapMaterials(holder);
                holder.SetActive(runner.Sim.Boat.Id == cls);
                _loaded[e.slug] = holder;
            }
            catch (Exception ex) { Debug.LogWarning("GlbBoatView: " + e.slug + ": " + ex.Message); _failed.Add(e.slug); }
            finally { _loading.Remove(e.slug); }
        }

        void SwapMaterials(GameObject go)
        {
            var sh = boatShader != null ? boatShader : Shader.Find("FoilLab/BoatLit");
            var cache = new Dictionary<Material, Material>();
            foreach (var r in go.GetComponentsInChildren<Renderer>(true))
            {
                var src = r.sharedMaterials; var dst = new Material[src.Length];
                for (int i = 0; i < src.Length; i++)
                {
                    var s = src[i]; if (s == null) continue;
                    if (!cache.TryGetValue(s, out var m))
                    {
                        m = new Material(sh) { name = s.name };
                        var c = s.HasProperty("_BaseColor") ? s.GetColor("_BaseColor") : s.HasProperty("_Color") ? s.GetColor("_Color") : Color.white;
                        m.SetVector("_BaseColor", new Vector4(c.r, c.g, c.b, 1));
                        var tex = s.HasProperty("_BaseMap") ? s.GetTexture("_BaseMap") : s.mainTexture;
                        if (tex != null) m.SetTexture("_BaseMap", tex);
                        m.SetFloat("_Metalness", s.HasProperty("_Metallic") ? s.GetFloat("_Metallic") : 0f);
                        m.SetFloat("_Roughness", s.HasProperty("_Smoothness") ? 1f - s.GetFloat("_Smoothness") : 0.5f);
                        m.SetFloat("_EnvIntensity", 1);
                        _mats.Add(m); cache[s] = m;
                    }
                    dst[i] = m;
                }
                r.sharedMaterials = dst;
            }
        }
    }
}
