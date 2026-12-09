// BuoysView.cs — buoys.js createBuoys in Unity: the channel buoys along the course (three reds off the lake side of the
// legs, two greens off the shore side, an amber past each gybe mark; the ones within 22 m of the beach dropped), as
// unity/tools/extract_landmarks.mjs baked them on course.json's marks (Data/Baked/landmarks/buoys-high.bytes, fltb v2):
// a faceted can, cone top, white band, mast and beacon bulb each, flat-shaded MeshStandard on FoilLab/Terrain with
// buoys.js's warm rim (LOOK.boat's rim, off by night) and three's scene fog. update(): each buoy floats at
// 0.85 x the swell - 0.08 m and rocks 0.07 rad on two slow sines; by night its bulb blinks (red 4 s, green 3.4 s, amber
// a quick double flash every 2.6 s, emissive 3.2 x (0.12 + 0.88 x flash)). No PointLights: in buoys.js the line that
// would add them sits inside a comment, so the web never shows them either. Not Firewatch-patched (they load after
// fw.patchObject on the web), not under env.tintUnderwater, no night reflection columns.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class BuoysView : MonoBehaviour
    {
        [Tooltip("Data/Baked/landmarks/buoys-high.bytes (unity/tools/extract_landmarks.mjs)")] [SerializeField] TextAsset bake;
        [SerializeField] Shader terrainShader;
        [SerializeField] SimRunner runner;
        [Tooltip("Follow its Day switch")] [SerializeField] EnvironmentView environment;
        [SerializeField] bool day = true;

        [System.Serializable] sealed class Extra { public int buoy = -1, part = -1; }
        [System.Serializable] sealed class BuoyInfo { public float x, z, rotY; public string kind; public bool lit; }
        [System.Serializable] sealed class Root { public BuoyInfo[] buoys; public float[] rim; }

        sealed class Item { public Transform t; public BuoyInfo b; public Material bulb; public Vector4 bulbCol; public float period, phase, seed; }
        readonly List<Item> _items = new List<Item>();
        readonly List<Material> _mats = new List<Material>();
        readonly HashSet<Material> _rimMats = new HashSet<Material>();   // rimPatch'd (buoyRim1): paint and the white band
        readonly List<Mesh> _meshes = new List<Mesh>();
        Vector4 _rim;
        bool _appliedDay = true;

        void Awake()
        {
            if (FoilLabLaunch.Lake != "cda") { enabled = false; return; }   // these buoys mark the CdA course
            if (bake == null) { Debug.LogWarning("BuoysView: assign the buoys bake"); return; }
            var shader = terrainShader != null ? terrainShader : Shader.Find("FoilLab/Terrain");
            var B = TerrainBake.Read(bake.bytes, j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            var root = JsonUtility.FromJson<Root>(B.Root);
            if (root?.buoys == null) return;
            _rim = root.rim != null && root.rim.Length == 4 ? new Vector4(root.rim[0], root.rim[1], root.rim[2], root.rim[3]) : Vector4.zero;
            var mats = new Material[B.Materials.Count];
            for (int i = 0; i < root.buoys.Length; i++)
            {
                var b = root.buoys[i];
                var go = new GameObject("buoy:" + b.kind);
                go.transform.SetParent(transform, false);
                _items.Add(new Item
                {
                    t = go.transform, b = b, seed = i * 1.37f, phase = i * 0.73f,
                    period = b.kind == "amber" ? 2.6f : b.kind == "red" ? 4.0f : 3.4f,   // blink: red / green slow, amber quick
                });
            }
            foreach (var e in B.Meshes)
            {
                var ex = JsonUtility.FromJson<Extra>(e.Extra);
                if (ex == null || ex.buoy < 0 || ex.buoy >= _items.Count) continue;
                var it = _items[ex.buoy];
                var part = new GameObject(e.Name.Length > 0 ? e.Name : "part " + ex.part);
                part.transform.SetParent(it.t, false);   // the parts sit at the buoy's origin (their geometry is translated)
                part.AddComponent<MeshFilter>().sharedMesh = BuildMesh(e);
                var mr = part.AddComponent<MeshRenderer>();
                var m = mats[e.Material] ?? (mats[e.Material] = Mat(shader, B.Materials[e.Material]));
                mr.sharedMaterial = m;
                mr.shadowCastingMode = (e.Flags & TerrainBake.Flags.CastShadow) != 0 ? ShadowCastingMode.On : ShadowCastingMode.Off;
                mr.receiveShadows = false;
                var em = PatchVal(B.Materials[e.Material].json, "emissive");
                if (em != null && (em[0] + em[1] + em[2]) > 0) { it.bulb = m; it.bulbCol = new Vector4(em[0], em[1], em[2], 0); }
            }
            ApplyMode();
        }

        Material Mat(Shader shader, TerrainBake.MaterialInfo info)
        {
            var m = new Material(shader) { name = "buoy " + (info.key ?? info.type) };
            m.SetVector("_BaseColor", new Vector4(info.color[0], info.color[1], info.color[2], 1));   // linear already
            m.SetFloat("_Roughness", info.roughness);
            m.SetFloat("_Metalness", info.metalness);
            m.SetFloat("_EnvIntensity", info.envMapIntensity);
            m.SetFloat("_VertexColors", info.vertexColors ? 1 : 0);
            m.SetFloat("_Cull", (float)(info.side == 2 ? CullMode.Off : info.side == 1 ? CullMode.Front : CullMode.Back));
            if (info.flatShading) { m.EnableKeyword("_FL_FLAT"); m.SetFloat("_Flat", 1); }
            m.SetFloat("_SceneFog", 1); m.SetFloat("_Curve", 0); m.SetFloat("_NoFw", 1);
            m.SetFloat("_LightScale", 1);
            if (info.key == "buoyRim1") _rimMats.Add(m);
            _mats.Add(m);
            return m;
        }

        Mesh BuildMesh(TerrainBake.MeshEntry e)
        {
            var P = e.Get("position").Floats; var nrm = e.Get("normal")?.Floats; int n = P.Length / 3;
            var v = new Vector3[n];
            for (int i = 0; i < n; i++) v[i] = new Vector3(P[i * 3], P[i * 3 + 1], -P[i * 3 + 2]);
            var mesh = new Mesh { name = e.Name };
            mesh.vertices = v;
            if (nrm != null) { var nv = new Vector3[n]; for (int i = 0; i < n; i++) nv[i] = new Vector3(nrm[i * 3], nrm[i * 3 + 1], -nrm[i * 3 + 2]); mesh.normals = nv; }
            int[] tri;
            if (e.Index != null) { tri = new int[e.Index.Length]; for (int i = 0; i < tri.Length; i++) tri[i] = (int)e.Index[i]; }
            else { tri = new int[n]; for (int i = 0; i < n; i++) tri[i] = i; }
            for (int i = 0; i + 2 < tri.Length; i += 3) { int t = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = t; }   // mirror flips winding
            mesh.SetTriangles(tri, 0, true);
            if (nrm == null) mesh.RecalculateNormals();
            _meshes.Add(mesh);
            return mesh;
        }

        /// <summary>buoys.js setMode: the rim by day only; the bulbs dark by day.</summary>
        void ApplyMode()
        {
            _appliedDay = day;
            foreach (var m in _mats) m.SetVector("_Rim", _rimMats.Contains(m) && day ? _rim : new Vector4(0, 0, 0, 1));
            if (day) foreach (var it in _items) it.bulb?.SetVector("_Emissive", Vector4.zero);
        }

        float Blink(Item it, float t)
        {
            float ph = ((t + it.phase) % it.period) / it.period;
            float Pulse(float c, float w) => Mathf.Exp(-Mathf.Pow((ph - c) / w, 2));   // soft-edged flash
            float on = it.b.kind == "amber" ? Mathf.Max(Pulse(0.1f, 0.05f), Pulse(0.3f, 0.05f)) : Pulse(0.15f, 0.08f);
            return 0.12f + 0.88f * on;   // a faint glow between flashes
        }

        void Update()
        {
            if (_items.Count == 0) return;
            if (environment != null) day = environment.Day;
            if (_appliedDay != day) ApplyMode();
            var sim = runner != null ? runner.Sim : null;
            double t = sim != null ? sim.St.T : Time.timeSinceLevelLoad;   // app.js: S.t ?? clock.elapsedTime
            var waves = runner != null ? runner.Waves : null;
            foreach (var it in _items)
            {
                double y = waves != null ? waves.HeightAt(it.b.x, it.b.z, t) : 0;
                if (double.IsNaN(y) || double.IsInfinity(y)) y = 0;
                float rx = 0.07f * Mathf.Sin((float)t * 1.1f + it.seed), rz = 0.07f * Mathf.Sin((float)t * 0.9f + it.seed * 1.7f);
                it.t.localPosition = new Vector3(it.b.x, (float)(y * 0.85 - 0.08), -it.b.z);   // floats a little low in the swell
                // three Euler XYZ (rx, rotY, rz) mirrored in z: Rx(-rx) Ry(-rotY) Rz(rz)
                it.t.localRotation = Quaternion.AngleAxis(-rx * Mathf.Rad2Deg, Vector3.right) * Quaternion.AngleAxis(-it.b.rotY * Mathf.Rad2Deg, Vector3.up)
                                   * Quaternion.AngleAxis(rz * Mathf.Rad2Deg, Vector3.forward);
                if (!day && it.bulb != null) it.bulb.SetVector("_Emissive", it.bulbCol * (3.2f * Blink(it, (float)t)));
            }
        }

        static float[] PatchVal(string json, string name)
        {
            var mt = System.Text.RegularExpressions.Regex.Match(json, "\"" + name + "\":(\\[[^\\]]*\\]|-?[0-9.eE+-]+)");
            if (!mt.Success) return null;
            var parts = mt.Groups[1].Value.Trim('[', ']').Split(',');
            var f = new float[parts.Length];
            for (int i = 0; i < parts.Length; i++) f[i] = float.Parse(parts[i], System.Globalization.CultureInfo.InvariantCulture);
            return f;
        }

        void OnDestroy()
        {
            foreach (var m in _mats) Destroy(m);
            foreach (var m in _meshes) Destroy(m);
        }
    }
}
