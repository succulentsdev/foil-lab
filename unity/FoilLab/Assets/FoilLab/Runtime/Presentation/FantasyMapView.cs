// FantasyMapView.cs — one fantasy map (src/maps/fantasy, phase 7d-2a) in Unity: the baked tile (extract_fantasy.mjs: buildScene() at t = 0, FLTB v2) drawn with
// FoilLab/FantasyFx, the sky dome (FoilLab/FantasySky) and the map's shared sky / light / fog uniforms (core.js applyAtmosphere, resolved by the bake) set as
// shader globals. The tile wraps round the boat every `tile` m as runtime.js does: instanced props in the vertex shader (uWrapC / uWrapT), the other meshes by
// moving them here. The map is picked by FoilLabLaunch.Map (else `mapId`); with neither the component is off.
// Not yet: the water, particles and trail shaders, each map's update() animation, windField (uWind stays at its default), the menu's map picker, and the
// hand-off of the sim's terrain queries (this view switches the lake's Environment View / Terrain View off).
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class FantasyMapView : MonoBehaviour
    {
        [Serializable] public sealed class MapAssets { public string id; [Tooltip("Data/Baked/fantasy/fantasy-<id>.bytes")] public TextAsset bake; [Tooltip("Data/Baked/fantasy/fantasy-<id>.json")] public TextAsset meta; }
        [SerializeField] MapAssets[] maps;
        [Tooltip("FoilLab/FantasyFx and FoilLab/FantasySky (found by name if empty)")] [SerializeField] Shader fxShader, skyShader;
        [SerializeField] SimRunner runner;
        [SerializeField] Camera viewCamera;
        [Tooltip("Used when FoilLabLaunch.Map is empty")] [SerializeField] string mapId = "";

        [Serializable] sealed class UEntry { public string n; public float[] v; }
        [Serializable] sealed class XZ { public float x, z; }
        [Serializable] sealed class Meta { public string id, name; public float tile = 2400, exposure = 1; public XZ spawn; public UEntry[] u; }
        [Serializable] sealed class FxExtra
        {
            public int feat; public float[] color, color2, emissive, emissive2, rim, params_, params2, detail, sway;
            public float rimPow = 3, alpha = 1, spec = 0.15f;
        }

        sealed class Batch { public Mesh mesh; public Material mat; public int count; public Bounds bounds; public MaterialPropertyBlock mpb; public ComputeBuffer m, c; public int layer; }
        sealed class Mover { public Transform t; public float hx, hz; public Quaternion rot; public Vector3 scale; public float y; }

        public string Id { get; private set; }
        public float Tile { get; private set; } = 2400;
        public Vector2 Spawn { get; private set; }
        TerrainBake _bake;
        Meta _meta;
        readonly List<Batch> _batches = new List<Batch>();
        readonly List<Mover> _movers = new List<Mover>();
        readonly List<Material> _mats = new List<Material>();
        readonly List<Mesh> _meshes = new List<Mesh>();
        readonly List<GameObject> _hidden = new List<GameObject>();
        GameObject _sky; Material _skyMat;
        float _savedExposure, _savedKind; bool _toneSaved;
        float _time;

        static readonly Matrix4x4 F = Matrix4x4.Scale(new Vector3(1, 1, -1));
        static readonly int IdInstM = Shader.PropertyToID("_FlInstMatrix"), IdInstC = Shader.PropertyToID("_FlInstColor");
        static readonly int IdTime = Shader.PropertyToID("uTime"), IdSkyTime = Shader.PropertyToID("uSkyTime"), IdWrapC = Shader.PropertyToID("uWrapC"), IdWrapT = Shader.PropertyToID("uWrapT");
        static readonly int IdWind = Shader.PropertyToID("uWind"), IdExposure = Shader.PropertyToID("toneMappingExposure"), IdKind = Shader.PropertyToID("FL_ToneMapKind");

        void Awake()
        {
            var id = !string.IsNullOrEmpty(FoilLabLaunch.Map) ? FoilLabLaunch.Map : mapId;
            MapAssets a = null;
            if (!string.IsNullOrEmpty(id) && maps != null) foreach (var m in maps) if (m != null && m.id == id && m.bake != null && m.meta != null) a = m;
            if (a == null) { enabled = false; return; }
            if (viewCamera == null) viewCamera = Camera.main;
            if (fxShader == null) fxShader = Shader.Find("FoilLab/FantasyFx");
            if (skyShader == null) skyShader = Shader.Find("FoilLab/FantasySky");
            if (fxShader == null || skyShader == null) { Debug.LogWarning("FantasyMapView: FoilLab/FantasyFx / FantasySky not found"); enabled = false; return; }
            Id = a.id;
            _meta = JsonUtility.FromJson<Meta>(a.meta.text.Replace("\"params\"", "\"params_\""));
            Tile = _meta.tile; if (_meta.spawn != null) Spawn = new Vector2(_meta.spawn.x, _meta.spawn.z);
            _bake = TerrainBake.Read(a.bake.bytes, j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            // the lake world gives way to the map (runtime.js hideLakeWorld)
            foreach (var go in new[] { FindFirstObjectByType<EnvironmentView>()?.gameObject, FindFirstObjectByType<TerrainView>()?.gameObject })
                if (go != null && go != gameObject && go.activeSelf) { go.SetActive(false); _hidden.Add(go); }
            ApplyAtmosphere();
            Build();
            BuildSky();
        }

        void ApplyAtmosphere()
        {
            if (_meta.u != null)
                foreach (var e in _meta.u)
                {
                    if (e.v == null) continue;
                    if (e.v.Length == 1) Shader.SetGlobalFloat(e.n, e.v[0]);
                    else if (e.v.Length == 3) Shader.SetGlobalVector(e.n, new Vector4(e.v[0], e.v[1], e.v[2], 0));
                    else if (e.v.Length == 4) Shader.SetGlobalVector(e.n, new Vector4(e.v[0], e.v[1], e.v[2], e.v[3]));
                }
            Shader.SetGlobalFloat(IdWrapT, Tile);
            Shader.SetGlobalVector(IdWind, new Vector4(0, 0, -1, 0));   // createSharedUniforms' default until windField is ported
            _savedExposure = Shader.GetGlobalFloat(IdExposure); _savedKind = Shader.GetGlobalFloat(IdKind); _toneSaved = true;
            Shader.SetGlobalFloat(IdExposure, _meta.exposure); Shader.SetGlobalFloat(IdKind, 1);   // runtime.js: ACESFilmic at the map's exposure
        }

        static float[] V(float[] a, int n, float d) { var r = new float[n]; for (int i = 0; i < n; i++) r[i] = a != null && i < a.Length ? a[i] : d; return r; }
        static void SetV(Material m, string n, float[] a, int len, float d) { var v = V(a, 4, d); m.SetVector(n, new Vector4(len > 0 ? v[0] : 0, len > 1 ? v[1] : 0, len > 2 ? v[2] : 0, len > 3 ? v[3] : 0)); }

        Material MakeMat(int index, bool instanced)
        {
            var info = _bake.Materials[index];
            var fx = JsonUtility.FromJson<FxExtra>((info.json ?? "{}").Replace("\"params\"", "\"params_\""));
            var m = new Material(fxShader) { name = "fantasy " + (info.name ?? "fx") + (instanced ? " (instanced)" : "") };
            SetV(m, "uColor", fx.color, 3, 0.53f); SetV(m, "uColor2", fx.color2 ?? fx.color, 3, 0.53f);
            SetV(m, "uEmissive", fx.emissive, 3, 0); SetV(m, "uEmissive2", fx.emissive2 ?? fx.emissive, 3, 0); SetV(m, "uRim", fx.rim, 3, 0);
            m.SetFloat("uRimPow", fx.rimPow); m.SetFloat("uAlpha", fx.alpha); m.SetFloat("uSpec", fx.spec);
            SetV(m, "uParams", fx.params_ ?? new float[] { 1, 1, 0, 1 }, 4, 0); SetV(m, "uParams2", fx.params2 ?? new float[] { 0, 1, 1, 0 }, 4, 0);
            SetV(m, "uDetail", fx.detail ?? new float[] { 0.5f, 0, 0, 0.9167f }, 4, 0); SetV(m, "uSway", fx.sway ?? new float[] { 0, 1, 1 }, 3, 0);
            m.SetFloat("_Feat", fx.feat);
            bool additive = info.blending == 2, blend = info.transparent || fx.alpha < 1 || additive;
            m.SetFloat("_SrcBlend", blend ? (float)BlendMode.SrcAlpha : 1); m.SetFloat("_DstBlend", blend ? (additive ? (float)BlendMode.One : (float)BlendMode.OneMinusSrcAlpha) : 0);
            m.SetFloat("_ZWrite", info.depthWrite && !blend ? 1 : 0);
            m.SetFloat("_Cull", info.side == 2 ? 0 : info.side == 1 ? 1 : 2);   // three: 0 front, 1 back, 2 double
            m.renderQueue = blend ? 3000 : 2000;
            if (instanced) m.EnableKeyword("_FL_INSTANCED");
            _mats.Add(m); return m;
        }

        static Matrix4x4 ToUnity(float[] e, int o = 0)
        {
            var m = new Matrix4x4();
            for (int c = 0; c < 4; c++) for (int r = 0; r < 4; r++) m[r, c] = e[o + c * 4 + r];
            return m;
        }

        Mesh MakeMesh(TerrainBake.MeshEntry e)
        {
            var pos = e.Get("position"); var nrm = e.Get("normal"); var uvA = e.Get("uv");
            int n = pos.Count; var P = pos.Floats; var v = new Vector3[n];
            for (int i = 0; i < n; i++) v[i] = new Vector3(P[i * 3], P[i * 3 + 1], -P[i * 3 + 2]);
            var mesh = new Mesh { name = e.Name, indexFormat = n > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            mesh.vertices = v;
            if (uvA != null && uvA.Floats != null && uvA.Count == n && uvA.ItemSize == 2)
            {
                var U = uvA.Floats; var uv = new Vector2[n];
                for (int i = 0; i < n; i++) uv[i] = new Vector2(U[i * 2], U[i * 2 + 1]);
                mesh.uv = uv;
            }
            if (nrm != null)
            {
                var N = nrm.Floats; var nv = new Vector3[n];
                for (int i = 0; i < n; i++) nv[i] = new Vector3(N[i * 3], N[i * 3 + 1], -N[i * 3 + 2]);
                mesh.normals = nv;
            }
            int[] tri;
            if (e.Index != null) { tri = new int[e.Index.Length]; for (int i = 0; i < tri.Length; i++) tri[i] = (int)e.Index[i]; }
            else { tri = new int[n]; for (int i = 0; i < n; i++) tri[i] = i; }
            for (int i = 0; i + 2 < tri.Length; i += 3) { int t = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = t; }
            mesh.SetTriangles(tri, 0, true);
            if (nrm == null) mesh.RecalculateNormals();
            mesh.UploadMeshData(true);
            _meshes.Add(mesh); return mesh;
        }

        void Build()
        {
            var plain = new Material[_bake.Materials.Count]; var inst = new Material[_bake.Materials.Count];
            foreach (var e in _bake.Meshes)
            {
                if (e.Kind == TerrainBake.Kind.Points || e.Get("position") == null) continue;
                var mesh = MakeMesh(e);
                var world = F * ToUnity(e.Matrix) * F;
                if (e.Kind == TerrainBake.Kind.Instanced)
                {
                    int n = e.InstanceCount; if (n == 0) continue;
                    var M = new Matrix4x4[n]; var C = new Vector4[n];
                    for (int i = 0; i < n; i++)
                    {
                        M[i] = world * F * ToUnity(e.InstanceMatrix, i * 16) * F;
                        C[i] = e.InstanceColor != null ? new Vector4(e.InstanceColor[i * 3], e.InstanceColor[i * 3 + 1], e.InstanceColor[i * 3 + 2], 1) : Vector4.one;
                    }
                    var b = new Batch { mesh = mesh, mat = inst[e.Material] ?? (inst[e.Material] = MakeMat(e.Material, true)), count = n, layer = gameObject.layer, mpb = new MaterialPropertyBlock(),
                        m = new ComputeBuffer(n, 64), c = new ComputeBuffer(n, 16), bounds = new Bounds(Vector3.zero, Vector3.one * (Tile * 3f)) };
                    b.m.SetData(M); b.c.SetData(C);
                    b.mpb.SetBuffer(IdInstM, b.m); b.mpb.SetBuffer(IdInstC, b.c);
                    _batches.Add(b);
                }
                else
                {
                    var go = new GameObject(e.Name) { layer = gameObject.layer };
                    go.transform.SetParent(transform, false);
                    go.AddComponent<MeshFilter>().sharedMesh = mesh;
                    var r = go.AddComponent<MeshRenderer>();
                    r.sharedMaterial = plain[e.Material] ?? (plain[e.Material] = MakeMat(e.Material, false));
                    r.shadowCastingMode = ShadowCastingMode.Off; r.receiveShadows = false;
                    var t = go.transform; t.position = world.GetColumn(3); t.rotation = world.rotation; t.localScale = world.lossyScale;
                    _movers.Add(new Mover { t = t, hx = world.m03, hz = -world.m23, rot = t.rotation, scale = t.localScale, y = world.m13 });
                }
            }
        }

        void BuildSky()
        {
            _sky = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            _sky.name = "FantasySky"; Destroy(_sky.GetComponent<Collider>());
            _sky.transform.SetParent(transform, false); _sky.transform.localScale = Vector3.one * 100000f;   // radius 50000, as runtime.js
            _skyMat = new Material(skyShader) { name = "fantasy sky" };
            var r = _sky.GetComponent<MeshRenderer>(); r.sharedMaterial = _skyMat; r.shadowCastingMode = ShadowCastingMode.Off; r.receiveShadows = false;
        }

        void LateUpdate()
        {
            if (_bake == null) return;
            _time += Time.deltaTime;
            double px = 0, pz = 0;
            if (runner != null && runner.Sim != null) { px = runner.Sim.St.Px; pz = runner.Sim.St.Pz; }   // web frame
            Shader.SetGlobalFloat(IdTime, _time); Shader.SetGlobalFloat(IdSkyTime, _time);
            Shader.SetGlobalVector(IdWrapC, new Vector4((float)px, (float)pz, 0, 0));
            if (_sky != null && viewCamera != null) _sky.transform.position = viewCamera.transform.position;
            float T = Tile;
            foreach (var m in _movers)   // runtime.js: tile children wrap round the boat
            {
                float dx = -T * Mathf.Round((m.hx - (float)px) / T), dz = -T * Mathf.Round((m.hz - (float)pz) / T);
                m.t.position = new Vector3(m.hx + dx, m.y, -(m.hz + dz));
            }
            foreach (var b in _batches)
            {
                b.bounds.center = new Vector3((float)px, 0, -(float)pz);
                var rp = new RenderParams(b.mat) { worldBounds = b.bounds, matProps = b.mpb, shadowCastingMode = ShadowCastingMode.Off, receiveShadows = false, layer = b.layer };
                Graphics.RenderMeshPrimitives(rp, b.mesh, 0, b.count);
            }
        }

        void OnDestroy()
        {
            foreach (var b in _batches) { b.m?.Release(); b.c?.Release(); }
            foreach (var m in _mats) Destroy(m);
            foreach (var m in _meshes) Destroy(m);
            if (_skyMat != null) Destroy(_skyMat);
            if (_toneSaved) { Shader.SetGlobalFloat(IdExposure, _savedExposure); Shader.SetGlobalFloat(IdKind, _savedKind); }
            foreach (var go in _hidden) if (go != null) go.SetActive(true);
        }
    }
}
