// FantasyMapView.cs — one fantasy map (src/maps/fantasy, phase 7d-2a) in Unity: the baked tile (extract_fantasy.mjs: buildScene() at t = 0, FLTB v2) drawn with
// FoilLab/FantasyFx, the sky dome (FoilLab/FantasySky) and the map's shared sky / light / fog uniforms (core.js applyAtmosphere, resolved by the bake) set as
// shader globals. The tile wraps round the boat every `tile` m as runtime.js does: instanced props in the vertex shader (uWrapC / uWrapT), the other meshes by
// moving them here. The map is picked by FoilLabLaunch.Map (else `mapId`); with neither the component is off.
// Not yet: the water, particles and trail shaders, each map's update() animation, windField (uWind stays at its default), the menu's map picker, and the
// hand-off of the sim's terrain queries (this view switches the lake's Environment View / Terrain View off).
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class FantasyMapView : MonoBehaviour
    {
        [Serializable] public sealed class MapAssets { public string id; [Tooltip("Data/Baked/fantasy/fantasy-<id>.bytes")] public TextAsset bake; [Tooltip("Data/Baked/fantasy/fantasy-<id>.json")] public TextAsset meta; [Tooltip("Data/Baked/fantasy/fantasy-<id>-anim.bytes (optional)")] public TextAsset anim; [Tooltip("Data/Baked/fantasy/fantasy-<id>-wind.json")] public TextAsset wind; }
        [SerializeField] MapAssets[] maps;
        [Tooltip("FoilLab/FantasyFx, FantasySky, FantasyWater, FantasyParticles and FantasyTrail (found by name if empty)")] [SerializeField] Shader fxShader, skyShader, waterShader, particleShader, trailShader;
        [SerializeField] SimRunner runner;
        [SerializeField] Camera viewCamera;
        [Tooltip("Used when FoilLabLaunch.Map is empty")] [SerializeField] string mapId = "";

        [Serializable] sealed class MeshExtra { public float[] follow, anim; }
        [Serializable] sealed class UEntry { public string n; public float[] v; }
        [Serializable] sealed class XZ { public float x, z; }
        [Serializable] sealed class Meta { public string id, name; public float tile = 2400, exposure = 1, waveHeight = 1, animDt = 2; public int animFrames; public XZ spawn; public UEntry[] u, w; public FantasyParticlesMeta particles; public FantasyTrailMeta trail; }
        [Serializable] sealed class FxExtra
        {
            public int feat; public float[] color, color2, emissive, emissive2, rim, params_, params2, detail, sway;
            public float rimPow = 3, alpha = 1, spec = 0.15f;
        }

        sealed class Batch { public Mesh mesh; public Material mat; public int count; public Bounds bounds; public MaterialPropertyBlock mpb; public ComputeBuffer m, c; public int layer; public float[] af; public Matrix4x4 world; public Matrix4x4[] M; }   // af: sampled [frame][instance][12] (-anim.bytes)
        sealed class Mover { public Transform t; public float fx, fz; public float hx, hz; public Quaternion rot; public Vector3 scale; public float y; public Vector3[] ap, asc; public Quaternion[] aq; }   // ap: (hx, y, hz) per sampled frame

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
        FantasyParticles _particles; FantasyTrail _trail;
        /// <summary>The map's windField(x, z, t) in tile coordinates (FantasyWinds, 7d-2d). Falls back to the slider's wind, straight.</summary>
        public Func<float, float, float, FantasyWind> WindField = (x, z, t) => new FantasyWind { Speed = 1, Direction = -Mathf.PI / 2 };
        GameObject _water; Material _waterMat; Mesh _waterMesh;
        readonly Vector4[] _waveA = new Vector4[14], _waveB = new Vector4[14];
        readonly double[] _ax = new double[14], _az = new double[14], _ak = new double[14], _aom = new double[14], _ba = new double[14], _bha = new double[14], _bph = new double[14], _blam = new double[14];
        Vector4 _ring; bool _hasRing; Vector3 _lastBoat; Vector3 _boatVel;
        float _savedExposure, _savedKind; bool _toneSaved;
        float _time;

        static readonly Matrix4x4 F = Matrix4x4.Scale(new Vector3(1, 1, -1));
        static readonly int IdInstM = Shader.PropertyToID("_FlInstMatrix"), IdInstC = Shader.PropertyToID("_FlInstColor");
        static readonly int IdTime = Shader.PropertyToID("uTime"), IdSkyTime = Shader.PropertyToID("uSkyTime"), IdWrapC = Shader.PropertyToID("uWrapC"), IdWrapT = Shader.PropertyToID("uWrapT");
        static readonly int IdWind = Shader.PropertyToID("uWind"), IdExposure = Shader.PropertyToID("toneMappingExposure"), IdKind = Shader.PropertyToID("FL_ToneMapKind");

        /// <summary>True when `maps` carries the baked tile and metadata for this id (the menu lists only those).</summary>
        public bool HasMap(string id) { if (maps != null) foreach (var m in maps) if (m != null && m.id == id && m.bake != null && m.meta != null) return true; return false; }

        void Awake()
        {
            var id = !string.IsNullOrEmpty(FoilLabLaunch.Map) ? FoilLabLaunch.Map : mapId;
            MapAssets a = null;
            if (!string.IsNullOrEmpty(id) && maps != null) foreach (var m in maps) if (m != null && m.id == id && m.bake != null && m.meta != null) a = m;
            if (a == null) { enabled = false; return; }
            if (viewCamera == null) viewCamera = Camera.main;
            if (fxShader == null) fxShader = Shader.Find("FoilLab/FantasyFx");
            if (skyShader == null) skyShader = Shader.Find("FoilLab/FantasySky");
            if (waterShader == null) waterShader = Shader.Find("FoilLab/FantasyWater");
            if (particleShader == null) particleShader = Shader.Find("FoilLab/FantasyParticles");
            if (trailShader == null) trailShader = Shader.Find("FoilLab/FantasyTrail");
            if (fxShader == null || skyShader == null || waterShader == null || particleShader == null || trailShader == null) { Debug.LogWarning("FantasyMapView: FoilLab/FantasyFx / Sky / Water / Particles / Trail not found"); enabled = false; return; }
            Id = a.id; _maps_anim = a.anim;
            if (runner != null) runner.WindBegin = WindBegin;
            _meta = JsonUtility.FromJson<Meta>(a.meta.text.Replace("\"params\"", "\"params_\""));
            Tile = _meta.tile; if (_meta.spawn != null) Spawn = new Vector2(_meta.spawn.x, _meta.spawn.z);
            { var wf = FantasyWinds.ForView(a.id, a.wind != null ? a.wind.text : null, Tile); if (wf != null) WindField = wf; }
            _bake = TerrainBake.Read(a.bake.bytes, j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            // the lake world gives way to the map (runtime.js hideLakeWorld)
            foreach (var go in new[] { FindFirstObjectByType<EnvironmentView>()?.gameObject, FindFirstObjectByType<TerrainView>()?.gameObject })
                if (go != null && go != gameObject && go.activeSelf) { go.SetActive(false); _hidden.Add(go); }
            ApplyAtmosphere();
            Build();
            BuildSky();
            BuildWater();
            _particles = new FantasyParticles(particleShader, _meta.particles, QualitySettings.GetQualityLevel() == 0, Field);
            _trail = new FantasyTrail(trailShader, _meta.trail, transform, gameObject.layer);
        }

        // runtime.js field(): tile coordinates, sanitised
        FantasyWind Field(float x, float z)
        {
            float T = Tile, a = x - T * Mathf.Round(x / T), b = z - T * Mathf.Round(z / T);
            var f = WindField(a, b, _time);
            return new FantasyWind { Speed = float.IsFinite(f.Speed) ? Mathf.Max(0, f.Speed) : 1, Direction = float.IsFinite(f.Direction) ? f.Direction : -Mathf.PI / 2,
                Turbulence = Mathf.Clamp01(f.Turbulence), Updraft = f.Updraft, Drag = Mathf.Clamp01(f.Drag) };
        }

        // runtime.js windBegin: the map's field at the boat -> this step's TWS / TWA (smoothed over 0.6 s). A direction shift is a lift or header: the helm keeps its heading,
        // the sails see the shifted wind. Returns the undo for after Sim.Step.
        bool _wInit; double _wMult = 1, _wDir = -Math.PI / 2, _wTurb, _wUp, _wDrag, _wEffTws, _wEffTwa;
        static double WrapA(double a) => Math.Atan2(Math.Sin(a), Math.Cos(a));
        Action WindBegin(FoilLab.Sim.FoilSim sim, float dt)
        {
            if (sim == null || !isActiveAndEnabled) return null;
            var st = sim.St; var ctl = sim.Ctl; const double BASE = -Math.PI / 2;
            var f = Field((float)st.Px, (float)st.Pz);
            double k = _wInit ? 1 - Math.Exp(-dt / 0.6) : 1; _wInit = true;
            _wMult += (f.Speed - _wMult) * k; _wDir += WrapA(f.Direction - _wDir) * k; _wTurb += (f.Turbulence - _wTurb) * k; _wUp += (f.Updraft - _wUp) * k; _wDrag += (f.Drag - _wDrag) * k;
            double g = Math.Sin(_time * 1.7) * 0.5 + Math.Sin(_time * 4.3 + 1.1) * 0.3 + Math.Sin(_time * 0.53 + 2.0) * 0.2, gust = g * _wTurb;
            bool flying = sim.Out != null && sim.Out.Flight > 0.9;
            double mult = _wMult * (1 + 0.35 * gust) * (1 + 0.05 * Math.Max(0, _wUp));
            if (!flying && _wDrag > 0) mult *= 1 - 0.55 * _wDrag;
            double shift = WrapA(_wDir - BASE) + gust * 0.12;
            double psi = st.Psi, fx = Math.Cos(psi), fz = -Math.Sin(psi), sx = Math.Sin(psi), sz = Math.Cos(psi); int side = st.TackSide;
            double TwaOf(double d) { double wx = -Math.Cos(d), wz = -Math.Sin(d); return Math.Atan2((wx * sx + wz * sz) * side, wx * fx + wz * fz); }
            double dTwa = WrapA(TwaOf(BASE + shift) - TwaOf(BASE)) * 180 / Math.PI;
            double baseTws = ctl.Tws, baseTwa = ctl.Twa;
            _wEffTws = baseTws * mult; _wEffTwa = Math.Min(180, Math.Max(-30, baseTwa + dTwa));
            ctl.Tws = _wEffTws; ctl.Twa = _wEffTwa;
            return () => { if (ctl.Tws == _wEffTws) ctl.Tws = baseTws; if (ctl.Twa == _wEffTwa) ctl.Twa = baseTwa; };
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

        TextAsset _maps_anim;
        // planar mirror (runtime.js prepass): half-res, the camera mirrored in y = 0 with the near plane clipped to the water; everything but the water and the trail
        float _mirrorAmt; Camera _rc; RenderTexture _rt; MeshRenderer _waterR;
        static readonly Matrix4x4 UvBias = new Matrix4x4(new Vector4(0.5f, 0, 0, 0), new Vector4(0, 0.5f, 0, 0), new Vector4(0, 0, 0.5f, 0), new Vector4(0.5f, 0.5f, 0.5f, 1));
        static void MirrorBegin(ScriptableRenderContext c, Camera cam) { if (cam.name == "FantasyMirrorCam") GL.invertCulling = true; }
        static void MirrorEnd(ScriptableRenderContext c, Camera cam) { if (cam.name == "FantasyMirrorCam") GL.invertCulling = false; }

        void RenderMirror()
        {
            var cam = viewCamera;
            if (_waterMat == null) return;
            if (_mirrorAmt <= 0 || cam == null || cam.transform.position.y < 0.02f) { _waterMat.SetFloat("uMirror", 0); return; }
            int w = Mathf.Max(64, cam.pixelWidth / 2), h = Mathf.Max(64, cam.pixelHeight / 2);
            if (_rt == null || _rt.width != w || _rt.height != h)
            {
                if (_rt != null) _rt.Release();
                _rt = new RenderTexture(w, h, 24, RenderTextureFormat.ARGBHalf) { name = "fantasy mirror", wrapMode = TextureWrapMode.Clamp };
                _waterMat.SetTexture("uReflTex", _rt);
            }
            if (_rc == null)
            {
                var go = new GameObject("FantasyMirrorCam"); go.transform.SetParent(transform, false);
                _rc = go.AddComponent<Camera>(); _rc.enabled = false;
                RenderPipelineManager.beginCameraRendering += MirrorBegin; RenderPipelineManager.endCameraRendering += MirrorEnd;
                _waterR = _water.GetComponent<MeshRenderer>();
            }
            _rc.CopyFrom(cam); _rc.enabled = false; _rc.targetTexture = null;
            var p = cam.transform.position; _rc.transform.position = new Vector3(p.x, -p.y, p.z);
            _rc.worldToCameraMatrix = cam.worldToCameraMatrix * Matrix4x4.Scale(new Vector3(1, -1, 1));
            var m = _rc.worldToCameraMatrix; var cn = m.MultiplyVector(Vector3.up).normalized; var cp = m.MultiplyPoint(Vector3.zero);
            _rc.projectionMatrix = _rc.CalculateObliqueMatrix(new Vector4(cn.x, cn.y, cn.z, -Vector3.Dot(cp, cn)));
            _waterMat.SetMatrix("uReflMatrix", UvBias * _rc.projectionMatrix * _rc.worldToCameraMatrix * F);   // the shader works in the web frame
            _waterMat.SetFloat("uMirror", _mirrorAmt);
            _waterR.enabled = false; _trail?.SetVisible(false);
            var rq = new RenderPipeline.StandardRequest { destination = _rt };
            if (RenderPipeline.SupportsRenderRequest(_rc, rq)) RenderPipeline.SubmitRenderRequest(_rc, rq); else { _rc.targetTexture = _rt; _rc.Render(); _rc.targetTexture = null; }
            _waterR.enabled = true; _trail?.SetVisible(true);
        }
        // FANM (extract_fantasy.mjs): gzip { u32 magic, u32 frames, u32 meshes; per mesh u32 bake index, u32 instances, f32[frames * instances * 12] }
        Dictionary<int, float[]> ReadAnim(TextAsset ta)
        {
            if (ta == null || _meta.animFrames < 2) return null;
            try
            {
                using var gz = new GZipStream(new MemoryStream(ta.bytes), CompressionMode.Decompress); using var ms = new MemoryStream(); gz.CopyTo(ms);
                var b = ms.ToArray(); if (BitConverter.ToUInt32(b, 0) != 0x4d4e4146u || BitConverter.ToInt32(b, 4) != _meta.animFrames) return null;
                var d = new Dictionary<int, float[]>(); int n = BitConverter.ToInt32(b, 8), o = 12;
                for (int k = 0; k < n; k++)
                {
                    int idx = BitConverter.ToInt32(b, o), cnt = BitConverter.ToInt32(b, o + 4); o += 8; var f = new float[_meta.animFrames * cnt * 12];
                    Buffer.BlockCopy(b, o, f, 0, f.Length * 4); o += f.Length * 4; d[idx] = f;
                }
                return d;
            }
            catch (Exception ex) { Debug.LogWarning("FantasyMapView: anim file unreadable: " + ex.Message); return null; }
        }

        // one instance's sampled 3x4 (web frame) lerped between two frames, as a Unity matrix
        static readonly float[] _t16 = new float[16];
        static Matrix4x4 InstAt(float[] af, int frames, int count, int i0, int i1, float a, int i)
        {
            int o0 = (i0 * count + i) * 12, o1 = (i1 * count + i) * 12;
            for (int k = 0; k < 16; k++) _t16[k] = 0; _t16[15] = 1;
            for (int c = 0; c < 4; c++) for (int r = 0; r < 3; r++) _t16[c * 4 + r] = Mathf.Lerp(af[o0 + c * 3 + r], af[o1 + c * 3 + r], a);
            return ToUnity(_t16);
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
            var animI = ReadAnim(_maps_anim);
            int mi = -1;
            foreach (var e in _bake.Meshes)
            {
                mi++;
                if (e.Kind == TerrainBake.Kind.Points || e.Get("position") == null) continue;
                var mesh = MakeMesh(e);
                var ex = JsonUtility.FromJson<MeshExtra>(e.Extra ?? "{}"); float fx = ex != null && ex.follow != null && ex.follow.Length > 1 ? ex.follow[0] : 0, fz = ex != null && ex.follow != null && ex.follow.Length > 1 ? ex.follow[1] : 0;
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
                    if (animI != null && animI.TryGetValue(mi, out var af) && af.Length == _meta.animFrames * n * 12) { b.af = af; b.world = world; b.M = M; }
                    b.mpb.SetBuffer(IdInstM, b.m); b.mpb.SetBuffer(IdInstC, b.c); b.mpb.SetVector("uFollow", new Vector4(fx, fz, 0, 0));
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
                    var mv = new Mover { t = t, fx = fx, fz = fz, hx = world.m03, hz = -world.m23, rot = t.rotation, scale = t.localScale, y = world.m13 };
                    int nf = _meta.animFrames;   // update() animation, sampled by extract_fantasy.mjs: world matrices, animDt s apart, looping
                    if (ex != null && ex.anim != null && nf > 1 && ex.anim.Length == nf * 16)
                    {
                        mv.ap = new Vector3[nf]; mv.aq = new Quaternion[nf]; mv.asc = new Vector3[nf];
                        for (int k = 0; k < nf; k++) { var wk = F * ToUnity(ex.anim, k * 16) * F; mv.ap[k] = new Vector3(wk.m03, wk.m13, -wk.m23); mv.aq[k] = wk.rotation; mv.asc[k] = wk.lossyScale; }
                    }
                    _movers.Add(mv);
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


        // runtime.js polarGrid: dense under the camera, sparse to the horizon (150 rings x 192 segments, 0.6 m .. 30 km), built in the web frame (z mirrored here)
        static Mesh PolarGrid(float rMin = 0.6f, float rMax = 30000f, int rings = 150, int segs = 192)
        {
            int n = (rings + 1) * segs + 1; var v = new Vector3[n]; var idx = new List<int>();
            for (int j = 0; j <= rings; j++)
            {
                float r = rMin * Mathf.Pow(rMax / rMin, j / (float)rings);
                for (int i = 0; i < segs; i++) { float a = i / (float)segs * Mathf.PI * 2f; v[1 + j * segs + i] = new Vector3(Mathf.Cos(a) * r, 0, -Mathf.Sin(a) * r); }
            }
            for (int i = 0; i < segs; i++) idx.AddRange(new[] { 0, 1 + i, 1 + (i + 1) % segs });
            for (int j = 0; j < rings; j++)
                for (int i = 0; i < segs; i++)
                {
                    int a = 1 + j * segs + i, b = 1 + j * segs + (i + 1) % segs, c = a + segs, d = b + segs;
                    idx.AddRange(new[] { a, c, b, b, c, d });   // web winding with two of each triple swapped: the mirror
                }
            var mesh = new Mesh { name = "fantasy water grid", indexFormat = IndexFormat.UInt32, vertices = v };
            mesh.SetTriangles(idx, 0, false);
            mesh.bounds = new Bounds(Vector3.zero, Vector3.one * (rMax * 2f));
            return mesh;
        }

        void BuildWater()
        {
            _waterMesh = PolarGrid();
            _waterMat = new Material(waterShader) { name = "fantasy water" };
            if (_meta.w != null)
                foreach (var e in _meta.w)
                {
                    if (e.v == null) continue;
                    if (e.n == "uMirror") { _mirrorAmt = e.v[0]; _waterMat.SetFloat(e.n, 0); continue; }   // set once the mirror renders (RenderMirror)
                    if (e.v.Length == 1) _waterMat.SetFloat(e.n, e.v[0]);
                    else if (e.v.Length == 3) _waterMat.SetVector(e.n, new Vector4(e.v[0], e.v[1], e.v[2], 0));
                    else if (e.v.Length == 4) { _waterMat.SetVector(e.n, new Vector4(e.v[0], e.v[1], e.v[2], e.v[3])); if (e.n == "uRing") { _ring = new Vector4(e.v[0], e.v[1], e.v[2], e.v[3]); _hasRing = true; } }
                    if (e.n == "uDispFade") Shader.SetGlobalFloat(e.n, e.v[0]);
                }
            _water = new GameObject("FantasyWater") { layer = gameObject.layer };
            _water.transform.SetParent(transform, false);
            _water.AddComponent<MeshFilter>().sharedMesh = _waterMesh;
            var r = _water.AddComponent<MeshRenderer>(); r.sharedMaterial = _waterMat; r.shadowCastingMode = ShadowCastingMode.Off; r.receiveShadows = false;
            if (runner != null && runner.Waves != null) runner.Waves.SetAmpScale(_meta.waveHeight);   // runtime.js: the map sets its own sea
        }

        void UpdateWater(double px, double pz, float dt)
        {
            Vector3 cam = viewCamera != null ? viewCamera.transform.position : Vector3.zero;
            _waterMat.SetVector("uCenter", new Vector4(cam.x, -cam.z, 0, 0));   // web xz of the camera
            Shader.SetGlobalVector("uCenter", new Vector4(cam.x, -cam.z, 0, 0));
            var boat = new Vector3((float)px, 0, (float)pz);
            if (dt > 0) { _boatVel = (boat - _lastBoat) / dt; if (_boatVel.sqrMagnitude > 2500f) _boatVel = Vector3.zero; }
            _lastBoat = boat;
            Shader.SetGlobalVector("uBoat", new Vector4(boat.x, 0, boat.z, 0)); Shader.SetGlobalVector("uBoatVel", new Vector4(_boatVel.x, 0, _boatVel.z, 0));
            Shader.SetGlobalFloat("uWaveT", runner != null && runner.Sim != null ? (float)runner.Sim.St.T : _time);
            if (runner != null && runner.Waves != null)
            {
                runner.Waves.FillUniforms(_ax, _az, _ak, _aom, _ba, _bha, _bph, _blam);
                for (int i = 0; i < 14; i++) { _waveA[i] = new Vector4((float)_ax[i], (float)_az[i], (float)_ak[i], (float)_aom[i]); _waveB[i] = new Vector4((float)_ba[i], (float)_bha[i], (float)_bph[i], (float)_blam[i]); }
                Shader.SetGlobalVectorArray("uWaveA", _waveA); Shader.SetGlobalVectorArray("uWaveB", _waveB);
            }
            if (_hasRing)   // keep the ring-ripple centre on the copy of the tile nearest the boat
            {
                float T = Tile, cx = _ring.x, cz = _ring.y;
                _waterMat.SetVector("uRing", new Vector4(cx + T * Mathf.Round(((float)px - cx) / T), cz + T * Mathf.Round(((float)pz - cz) / T), _ring.z, _ring.w));
            }
        }

        void LateUpdate()
        {
            if (_bake == null) return;
            _time += Time.deltaTime;
            double px = 0, pz = 0;
            if (runner != null && runner.Sim != null) { px = runner.Sim.St.Px; pz = runner.Sim.St.Pz; }   // web frame
            Shader.SetGlobalFloat(IdTime, _time); Shader.SetGlobalFloat(IdSkyTime, _time);
            Shader.SetGlobalVector(IdWrapC, new Vector4((float)px, (float)pz, 0, 0));
            UpdateWater(px, pz, Time.deltaTime);
            if (viewCamera != null)
            {
                var cp = viewCamera.transform.position;
                _particles.Update(_time, Time.deltaTime, (float)px, (float)pz, cp.x, -cp.z, 12f, viewCamera);
                _particles.Draw(cp, gameObject.layer);
            }
            _trail.Update(_time, (float)px, (float)pz, (x, z) => runner != null && runner.Waves != null && runner.Sim != null ? (float)runner.Waves.HeightAt(x, z, runner.Sim.St.T) : 0f);
            if (_sky != null && viewCamera != null) _sky.transform.position = viewCamera.transform.position;
            float T = Tile;
            foreach (var m in _movers)   // runtime.js: tile children wrap round the boat
            {
                if (m.ap != null)
                {
                    int n = m.ap.Length; float ft = Mathf.Repeat(_time / _meta.animDt, n); int i0 = (int)ft % n, i1 = (i0 + 1) % n; float a = ft - Mathf.Floor(ft);
                    var p = Vector3.Lerp(m.ap[i0], m.ap[i1], a); m.hx = p.x; m.y = p.y; m.hz = p.z;
                    m.t.rotation = Quaternion.Slerp(m.aq[i0], m.aq[i1], a); m.t.localScale = Vector3.Lerp(m.asc[i0], m.asc[i1], a);
                }
                if (m.fx != 0 || m.fz != 0) { m.t.position = new Vector3(m.hx + m.fx * (float)px, m.y, -(m.hz + m.fz * (float)pz)); continue; }   // update(): rides with the boat
                float dx = -T * Mathf.Round((m.hx - (float)px) / T), dz = -T * Mathf.Round((m.hz - (float)pz) / T);
                m.t.position = new Vector3(m.hx + dx, m.y, -(m.hz + dz));
            }
            foreach (var b in _batches)
            {
                if (b.af != null)
                {
                    int nf = _meta.animFrames; float ft = Mathf.Repeat(_time / _meta.animDt, nf); int i0 = (int)ft % nf, i1 = (i0 + 1) % nf; float fa = ft - Mathf.Floor(ft);
                    for (int i = 0; i < b.count; i++) b.M[i] = b.world * F * InstAt(b.af, nf, b.count, i0, i1, fa, i) * F;
                    b.m.SetData(b.M);
                }
                b.bounds.center = new Vector3((float)px, 0, -(float)pz);
                var rp = new RenderParams(b.mat) { worldBounds = b.bounds, matProps = b.mpb, shadowCastingMode = ShadowCastingMode.Off, receiveShadows = false, layer = b.layer };
                Graphics.RenderMeshPrimitives(rp, b.mesh, 0, b.count);
            }
            RenderMirror();
        }

        void OnDestroy()
        {
            if (runner != null && runner.WindBegin != null) runner.WindBegin = null;
            RenderPipelineManager.beginCameraRendering -= MirrorBegin; RenderPipelineManager.endCameraRendering -= MirrorEnd;
            if (_rt != null) _rt.Release();
            foreach (var b in _batches) { b.m?.Release(); b.c?.Release(); }
            foreach (var m in _mats) Destroy(m);
            foreach (var m in _meshes) Destroy(m);
            if (_skyMat != null) Destroy(_skyMat);
            _particles?.Dispose(); _trail?.Dispose();
            if (_waterMat != null) Destroy(_waterMat);
            if (_waterMesh != null) Destroy(_waterMesh);
            if (_toneSaved) { Shader.SetGlobalFloat(IdExposure, _savedExposure); Shader.SetGlobalFloat(IdKind, _savedKind); }
            foreach (var go in _hidden) if (go != null) go.SetActive(true);
        }
    }
}
