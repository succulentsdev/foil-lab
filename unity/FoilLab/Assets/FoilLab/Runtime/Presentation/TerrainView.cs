// TerrainView.cs — terrain.js's CdA terrain in Unity: the createTerrain() bake (Data/Baked/terrain/terrain-high.bytes:
// the three DEM grids, lakebed, underwater rocks / kelp / bushes, 56k lidar + procedural trees in culling tiles, the
// ridge tree lines; the ground only with Draw Ground, as TerrainGroundView draws it), drawn with FoilLab/Terrain, and terrain.js's CPU queries (TerrainQueries) from the DEM PNGs.
//
// Frames: the bake is in the web frame. Vertices and normals are mirrored in z with the winding reversed, and every
// matrix M becomes F·M·F (F = diag(1, 1, -1)), so world = F·(web world) as SimToUnity. Put this on an object at the
// origin (terrain.js's group sits at the slide shift, 0 for the CdA course).
// The same component draws the landmarks bake (landmarks.js: Data/Baked/landmarks/landmarks-high.bytes, version 2):
// the materials' maps, emissive (by day / night, applyMode), the shore drape's contact AO, three's scene fog and no
// curvature drop; landmarks.glows (night only) with FoilLab/LandmarkGlows; update()'s far-prop culling (hideBeyond);
// the shoreline accent PointLights (URP point lights: intensity / pi as the sun, range = distance; three's decay 2.6
// becomes URP's inverse square). Not ported for the landmarks: the terrain's ground layers on the shore drape
// (opts.patchGround), env.tintUnderwater, their night reflection columns (env.setNightLights).
// Night shore lights: FoilLab/TerrainLights. Not drawn: terrain.uwRockShadows (soft contact decals under the boulders,
// a generated texture on a MeshBasicMaterial; the boulders' own shading carries them).
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    /// <summary>One non-CdA lake's baked data (areas.js ?lake=): the web loads only that lake's DEMs and has no shore field, ortho or course there.</summary>
    [System.Serializable]
    public sealed class LakeAssets
    {
        public string id;
        public TextAsset bake, demNear, demMid, demFar, ground;
        public static LakeAssets Find(LakeAssets[] a, string id)
        {
            if (a != null && id != null && id != "cda") foreach (var l in a) if (l != null && l.id == id && l.bake != null && l.demNear != null) return l;
            return null;
        }
    }

    public sealed class TerrainView : MonoBehaviour
    {
        [Tooltip("Data/Baked/terrain/terrain-high.bytes (unity/tools/extract_terrain.mjs)")] [SerializeField] TextAsset bake;
        [SerializeField] Shader terrainShader;
        [Tooltip("FoilLab/TerrainLights (night shore lights)")] [SerializeField] Shader lightsShader;
        [Tooltip("Landmarks bake only: FoilLab/LandmarkGlows (found by name if empty)")] [SerializeField] Shader glowsShader;
        [SerializeField] bool day = true;
        [Tooltip("Also draw the DEM grids and lake beds (off: TerrainGroundView / Environment View's Terrain Ground draws them)")]
        [SerializeField] bool drawGround;
        [Tooltip("Optional: follow its Day switch and the sun direction (TREE_LIGHT.uTreeSun / uFogSunDir)")]
        [SerializeField] EnvironmentView environment;
        [Tooltip("Data/Baked/cda-near.png.bytes, cda-mid, cda-far (copies of assets/cda-*.png)")]
        [SerializeField] TextAsset demNear, demMid, demFar;
        [Tooltip("Data/Baked/shore-field.png.bytes and shore-sdf.bin.bytes (as on Environment View)")]
        [SerializeField] TextAsset shoreFieldPng, shoreSdf;
        [Tooltip("?lake= sailing areas other than CdA (Data/Baked/terrain/terrain-high-<id>.bytes, areas/<id>-near|mid|far.png.bytes, terrain-ground-<id>.bytes). Picked by FoilLabLaunch.Lake; no shore field there.")]
        [SerializeField] LakeAssets[] lakes;

        int NoReflectLayer => environment != null ? environment.NoReflectLayer : 4;
        public TerrainQueries Queries { get; private set; }
        /// <summary>True when this lake's baked data is wired (the menu's Lake picker lists only those).</summary>
        public bool HasLake(string id) => LakeAssets.Find(lakes, id) != null;
        public TerrainBake Bake { get; private set; }

        sealed class Batch { public Mesh mesh; public Material mat; public MaterialPropertyBlock mpb; public ComputeBuffer m, c, k; public int layer; public int count; public Bounds bounds; public ShadowCastingMode cast; public bool receive; public bool nightOnly, hidden; public float hideBeyond; public Vector3 bsCentre; public float bsRadius; }
        // landmarks (bake v2): renderers that update() culls or applyMode shows by night, the glows, the accent lights
        sealed class Culled { public Renderer r; public bool nightOnly; public float hideBeyond; public Vector3 c; public float radius; }
        readonly List<Culled> _culled = new List<Culled>();
        readonly List<Texture2D> _texs = new List<Texture2D>();
        Texture2D[] _tex;
        Material _glowMat; ComputeBuffer _glows; int _glowCount; Bounds _glowBounds;
        readonly List<(Light l, float day, float night)> _accents = new List<(Light, float, float)>();
        bool Landmarks => Bake != null && Bake.Version >= 2;
        [System.Serializable] sealed class MeshExtra { public bool nightOnly; public float hideBeyond; public float[] bs; }
        [System.Serializable] sealed class LmLight { public float[] p, color; public float distance, decay, day, night; }
        [System.Serializable] sealed class LmRoot { public LmLight[] lights; }
        readonly List<Batch> _batches = new List<Batch>();
        readonly List<Material> _mats = new List<Material>();
        readonly List<Mesh> _meshes = new List<Mesh>();
        Material[] _plain, _inst;
        bool _appliedDay;
        Material _lightsMat; ComputeBuffer _lights; int _lightCount; Bounds _lightBounds;

        static readonly Matrix4x4 F = Matrix4x4.Scale(new Vector3(1, 1, -1));
        static readonly int IdInstM = Shader.PropertyToID("_FlInstMatrix"), IdInstC = Shader.PropertyToID("_FlInstColor"), IdInstK = Shader.PropertyToID("_FlInstBase");

        void Awake()
        {
            if (demNear == null && FoilLabLaunch.Lake != "cda") return;   // the landmarks instance (no DEMs): the CdA resort has no place on another lake
            var lk = LakeAssets.Find(lakes, FoilLabLaunch.Lake);
            if (lk != null) { bake = lk.bake ?? bake; demNear = lk.demNear; demMid = lk.demMid; demFar = lk.demFar; shoreFieldPng = null; shoreSdf = null; }
            if (demNear != null && demMid != null && demFar != null)
            {
                ShoreField shore = null;
                if (shoreFieldPng != null && shoreSdf != null)
                    shore = new ShoreField(EnvironmentView.DecodeShorePng(shoreFieldPng.bytes), ShoreField.ReadSdf(shoreSdf.bytes));
                Queries = new TerrainQueries(Dem(demNear, out int wn), wn, Dem(demMid, out int wm), wm, Dem(demFar, out int wf), wf, shore);
            }
            if (bake == null || terrainShader == null) { Debug.LogWarning("TerrainView: assign the terrain bake and FoilLab/Terrain"); return; }
            Bake = TerrainBake.Read(bake.bytes, j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            Build();
            ApplyMode();
        }

        static byte[] Dem(TextAsset t, out int w)
        {
            var rgba = EnvironmentView.DecodeShorePng(t.bytes);   // any PNG, web row order, exact bytes
            w = (int)System.Math.Round(System.Math.Sqrt(rgba.Length / 4));   // the DEMs are square
            return rgba;
        }

        void Build()
        {
            int nm = Bake.Materials.Count;
            _plain = new Material[nm]; _inst = new Material[nm];
            var meshCache = new Dictionary<string, Mesh>();
            int skipped = 0;
            foreach (var e in Bake.Meshes)
            {
                if (!drawGround && IsGround(e.Name)) continue;
                if (FoilLabLaunch.Lake == "sfbay" && (e.Name.StartsWith("terrain.trees") || e.Name.StartsWith("terrain.ridgeTrees"))) continue;   // the bake's conifers are the wrong biome for the bay
                if (e.Kind == TerrainBake.Kind.Points) { if (e.Name == "terrain.lights") BuildLights(e); else if (e.Name == "landmarks.glows") BuildGlows(e); else skipped++; continue; }
                var ex = Landmarks ? JsonUtility.FromJson<MeshExtra>(e.Extra) : null;
                if (e.Name == "terrain.uwRockShadows") { skipped++; continue; }
                var info = Bake.Materials[e.Material];
                if (info.type == "MeshBasicMaterial" || info.type == "ShaderMaterial") { skipped++; continue; }
                var mesh = GetMesh(e, meshCache);
                var groupM = transform.localToWorldMatrix * F * ToUnity(e.Matrix) * F;
                bool cast = (e.Flags & TerrainBake.Flags.CastShadow) != 0, receive = (e.Flags & TerrainBake.Flags.ReceiveShadow) != 0;
                if (e.Kind == TerrainBake.Kind.Instanced)
                {
                    int n = e.InstanceCount; if (n == 0) continue;
                    var M = new Matrix4x4[n]; var C = new Vector4[n];
                    var b = new Bounds(); float r = mesh.bounds.extents.magnitude;
                    for (int i = 0; i < n; i++)
                    {
                        M[i] = groupM * F * ToUnity(e.InstanceMatrix, i * 16) * F;
                        C[i] = e.InstanceColor != null ? new Vector4(e.InstanceColor[i * 3], e.InstanceColor[i * 3 + 1], e.InstanceColor[i * 3 + 2], 1) : Vector4.one;
                        var c = M[i].MultiplyPoint3x4(mesh.bounds.center);
                        float s = Mathf.Max(M[i].GetColumn(0).magnitude, M[i].GetColumn(1).magnitude, M[i].GetColumn(2).magnitude) * r;
                        var bi = new Bounds(c, Vector3.one * 2 * s);
                        if (i == 0) b = bi; else b.Encapsulate(bi);
                    }
                    var bt = new Batch { layer = (e.Flags & TerrainBake.Flags.NoReflect) != 0 ? NoReflectLayer : gameObject.layer, mesh = mesh, mat = Mat(e.Material, true), count = n, bounds = b, mpb = new MaterialPropertyBlock(),
                        m = new ComputeBuffer(n, 64), c = new ComputeBuffer(n, 16),
                        cast = cast ? ShadowCastingMode.On : ShadowCastingMode.Off, receive = receive };
                    bt.m.SetData(M); bt.c.SetData(C);
                    // aKBase (InstancedBufferAttribute, kelp / bush root colour); a 1-element stand-in elsewhere
                    var kb = e.Get("aKBase");
                    bt.k = new ComputeBuffer(kb != null && kb.MeshPerAttribute > 0 ? n : 1, 16);
                    if (kb != null && kb.MeshPerAttribute > 0)
                    {
                        var K = new Vector4[n]; var kf = kb.Floats;
                        for (int i = 0; i < n; i++) K[i] = new Vector4(kf[i * 3], kf[i * 3 + 1], kf[i * 3 + 2], 1);
                        bt.k.SetData(K);
                    }
                    else bt.k.SetData(new[] { Vector4.one });
                    bt.mpb.SetBuffer(IdInstM, bt.m); bt.mpb.SetBuffer(IdInstC, bt.c); bt.mpb.SetBuffer(IdInstK, bt.k);
                    if (ex != null)
                    {
                        bt.nightOnly = ex.nightOnly; bt.hideBeyond = ex.hideBeyond;
                        if (ex.bs != null && ex.bs.Length == 4) { bt.bsCentre = transform.TransformPoint(new Vector3(ex.bs[0], ex.bs[1], -ex.bs[2])); bt.bsRadius = ex.bs[3]; }
                    }
                    _batches.Add(bt);
                }
                else
                {
                    var go = new GameObject(e.Name);
                    go.transform.SetParent(transform, false);
                    var local = F * ToUnity(e.Matrix) * F;
                    if (local.ValidTRS()) { go.transform.localPosition = local.GetPosition(); go.transform.localRotation = local.rotation; go.transform.localScale = local.lossyScale; }
                    go.AddComponent<MeshFilter>().sharedMesh = mesh;
                    var mr = go.AddComponent<MeshRenderer>();
                    mr.sharedMaterial = Mat(e.Material, false);
                    mr.shadowCastingMode = cast ? ShadowCastingMode.On : ShadowCastingMode.Off;
                    mr.receiveShadows = receive;
                    go.isStatic = true;
                    if ((e.Flags & TerrainBake.Flags.NoReflect) != 0) go.layer = NoReflectLayer;   // env.js: userData.noReflect
                    if (ex != null && (ex.nightOnly || ex.hideBeyond > 0))
                    {
                        var cu = new Culled { r = mr, nightOnly = ex.nightOnly, hideBeyond = ex.hideBeyond };
                        if (ex.bs != null && ex.bs.Length == 4) { cu.c = transform.TransformPoint(new Vector3(ex.bs[0], ex.bs[1], -ex.bs[2])); cu.radius = ex.bs[3]; }
                        _culled.Add(cu);
                    }
                }
            }
            if (skipped > 0) Debug.Log($"TerrainView: {skipped} meshes not drawn (rock contact-shadow decals)");
            if (Landmarks) BuildAccents();
        }

        // landmarks.js accentPts: warm shoreline PointLights (intensity 7 by night, 0 by day)
        void BuildAccents()
        {
            var root = JsonUtility.FromJson<LmRoot>(Bake.Root);
            if (root?.lights == null) return;
            foreach (var a in root.lights)
            {
                var go = new GameObject("landmarks.accent");
                go.transform.SetParent(transform, false);
                go.transform.localPosition = new Vector3(a.p[0], a.p[1], -a.p[2]);
                var l = go.AddComponent<Light>();
                l.type = LightType.Point;
                l.color = new Color(a.color[0], a.color[1], a.color[2]).gamma;   // Unity colours are sRGB-authored
                l.range = a.distance > 0 ? a.distance : 10f;
                l.shadows = LightShadows.None;
                _accents.Add((l, a.day / Mathf.PI, a.night / Mathf.PI));   // three's BRDF_Lambert has the 1/pi, URP's doesn't
            }
        }

        // landmarks.glows: position + vertex colour per point -> _FlGlows
        void BuildGlows(TerrainBake.MeshEntry e)
        {
            var shader = glowsShader != null ? glowsShader : Shader.Find("FoilLab/LandmarkGlows");
            var P = e.Get("position")?.Floats; var C = e.Get("color")?.Floats;
            if (shader == null || P == null) return;
            int n = P.Length / 3, k = e.Get("color")?.ItemSize ?? 3; if (n == 0) return;
            var M = transform.localToWorldMatrix * F * ToUnity(e.Matrix) * F;
            var data = new float[n * 6];
            for (int i = 0; i < n; i++)
            {
                var w = M.MultiplyPoint3x4(new Vector3(P[i * 3], P[i * 3 + 1], -P[i * 3 + 2]));
                if (i == 0) _glowBounds = new Bounds(w, Vector3.one); else _glowBounds.Encapsulate(w);
                data[i * 6] = w.x; data[i * 6 + 1] = w.y; data[i * 6 + 2] = w.z;
                data[i * 6 + 3] = C != null ? C[i * k] : 1; data[i * 6 + 4] = C != null ? C[i * k + 1] : 1; data[i * 6 + 5] = C != null ? C[i * k + 2] : 1;
            }
            _glowBounds.Expand(10f);
            _glows = new ComputeBuffer(n, 24); _glows.SetData(data); _glowCount = n;
            _glowMat = new Material(shader) { name = "landmarks glows" };
            _glowMat.SetBuffer("_FlGlows", _glows);
            var j = Bake.Materials[e.Material].json;
            var sz = PatchVal(j, "size"); if (sz != null) _glowMat.SetFloat("_Size", sz[0]);
            var mp = PatchVal(j, "map"); if (mp != null) _glowMat.SetTexture("_Map", Tex((int)mp[0]));
            _mats.Add(_glowMat);
        }

        /// <summary>The bake's DataTexture i as a Texture2D (sRGB / linear, repeat / clamp, mipmaps, anisotropy 4 as three).</summary>
        Texture2D Tex(int i)
        {
            if (i < 0 || i >= Bake.Textures.Count) return null;
            if (_tex == null) _tex = new Texture2D[Bake.Textures.Count];
            if (_tex[i] != null) return _tex[i];
            var t = Bake.Textures[i];
            var tx = new Texture2D(t.Width, t.Height, t.Channels == 1 ? TextureFormat.R8 : TextureFormat.RGBA32, t.Mipmaps && t.Channels == 4, !t.Srgb)
            {
                name = t.Name, wrapMode = t.Repeat ? TextureWrapMode.Repeat : TextureWrapMode.Clamp,
                filterMode = t.Mipmaps ? FilterMode.Trilinear : FilterMode.Bilinear, anisoLevel = t.Mipmaps ? 4 : 0,
            };
            if (t.Mipmaps && t.Channels == 4) { var mip0 = new Color32[t.Width * t.Height]; for (int q = 0; q < mip0.Length; q++) mip0[q] = new Color32(t.Data[q * 4], t.Data[q * 4 + 1], t.Data[q * 4 + 2], t.Data[q * 4 + 3]); tx.SetPixels32(mip0); }
            else tx.LoadRawTextureData(t.Data);
            tx.Apply(t.Mipmaps && t.Channels == 4, true);
            _tex[i] = tx; _texs.Add(tx);
            return tx;
        }

        // terrain.lights (LIGHT_VS / LIGHT_FS): position, aColor, aSize, aPhase per light -> _FlLights
        void BuildLights(TerrainBake.MeshEntry e)
        {
            if (lightsShader == null) return;
            var P = e.Get("position")?.Floats; var C = e.Get("aColor")?.Floats; var S = e.Get("aSize")?.Floats; var Ph = e.Get("aPhase")?.Floats;
            if (P == null || C == null || S == null || Ph == null) return;
            int n = P.Length / 3; if (n == 0) return;
            var M = transform.localToWorldMatrix * F * ToUnity(e.Matrix) * F;
            var data = new float[n * 8];
            for (int i = 0; i < n; i++)
            {
                var w = M.MultiplyPoint3x4(new Vector3(P[i * 3], P[i * 3 + 1], -P[i * 3 + 2]));
                if (i == 0) _lightBounds = new Bounds(w, Vector3.one); else _lightBounds.Encapsulate(w);
                data[i * 8] = w.x; data[i * 8 + 1] = w.y; data[i * 8 + 2] = w.z; data[i * 8 + 3] = S[i];
                data[i * 8 + 4] = C[i * 3]; data[i * 8 + 5] = C[i * 3 + 1]; data[i * 8 + 6] = C[i * 3 + 2]; data[i * 8 + 7] = Ph[i];
            }
            _lightBounds.Expand(100f);
            _lights = new ComputeBuffer(n, 32); _lights.SetData(data); _lightCount = n;
            _lightsMat = new Material(lightsShader) { name = "terrain lights" };
            _lightsMat.SetBuffer("_FlLights", _lights);
            var info = Bake.Materials[e.Material];
            var it = PatchVal(info.json, "uIntensity");
            _lightsMat.SetFloat("uIntensity", it != null ? it[0] : 1.6f);
            _mats.Add(_lightsMat);
        }

        static bool IsGround(string n) => n == "terrain.near" || n == "terrain.mid" || n == "terrain.far" || n == "terrain.bed" || n == "terrain.bedFar";

        // three column-major elements -> Unity Matrix4x4 (same matrix, web frame)
        static Matrix4x4 ToUnity(float[] e, int o = 0)
        {
            var m = new Matrix4x4();
            for (int c = 0; c < 4; c++) for (int r = 0; r < 4; r++) m[r, c] = e[o + c * 4 + r];
            return m;
        }

        Mesh GetMesh(TerrainBake.MeshEntry e, Dictionary<string, Mesh> cache)
        {
            var pos = e.Get("position"); var nrm = e.Get("normal"); var col = e.Get("color");
            string key = TerrainBake.Fnv(pos.Data) + "/" + (e.Index != null ? TerrainBake.Fnv(e.Index) : 0) + "/" + (col != null ? TerrainBake.Fnv(col.Data) : 0) + "/" + pos.Count;
            if (cache.TryGetValue(key, out var hit)) return hit;
            int n = pos.Count; var P = pos.Floats;
            var v = new Vector3[n];
            for (int i = 0; i < n; i++) v[i] = new Vector3(P[i * 3], P[i * 3 + 1], -P[i * 3 + 2]);
            var mesh = new Mesh { name = e.Name, indexFormat = n > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            mesh.vertices = v;
            var aH = e.Get("aH");   // kelp / bush: height along the plant (sway weight, colour ramp) -> uv1.x
            if (aH != null && aH.MeshPerAttribute == 0 && aH.Count == n)
            {
                var hv = new Vector2[n]; var hf = aH.Floats;
                for (int i = 0; i < n; i++) hv[i] = new Vector2(hf[i], 0);
                mesh.SetUVs(1, hv);
            }
            var uvA = e.Get("uv");   // landmark maps
            if (uvA != null && uvA.MeshPerAttribute == 0 && uvA.Count == n && uvA.Floats != null)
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
            if (col != null && col.Floats != null)
            {
                var Cc = col.Floats; var cv = new Color[n]; int k = col.ItemSize;
                for (int i = 0; i < n; i++) cv[i] = new Color(Cc[i * k], Cc[i * k + 1], Cc[i * k + 2], k > 3 ? Cc[i * k + 3] : 1);
                mesh.colors = cv;   // linear, as three's vertex colours; Unity passes them through unconverted
            }
            int[] tri;
            if (e.Index != null) { tri = new int[e.Index.Length]; for (int i = 0; i < tri.Length; i++) tri[i] = (int)e.Index[i]; }
            else { tri = new int[n]; for (int i = 0; i < n; i++) tri[i] = i; }
            for (int i = 0; i + 2 < tri.Length; i += 3) { int t = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = t; }   // mirror flips winding
            mesh.SetTriangles(tri, 0, true);
            if (nrm == null) mesh.RecalculateNormals();
            mesh.UploadMeshData(true);
            cache[key] = mesh; _meshes.Add(mesh);
            return mesh;
        }

        Material Mat(int index, bool instanced)
        {
            var arr = instanced ? _inst : _plain;
            if (arr[index] != null) return arr[index];
            var info = Bake.Materials[index];
            var m = new Material(terrainShader) { name = "terrain " + (info.key ?? info.type) + (instanced ? " (instanced)" : "") };
            m.SetFloat("_Roughness", info.roughness);
            m.SetFloat("_Metalness", info.metalness);
            m.SetFloat("_EnvIntensity", info.envMapIntensity);
            m.SetFloat("_VertexColors", info.vertexColors ? 1 : 0);
            m.SetFloat("_Cull", (float)(info.side == 2 ? CullMode.Off : info.side == 1 ? CullMode.Front : CullMode.Back));
            if (instanced) { m.EnableKeyword("_FL_INSTANCED"); m.SetFloat("_Instanced", 1); }
            if (info.flatShading) { m.EnableKeyword("_FL_FLAT"); m.SetFloat("_Flat", 1); }
            var j = info.json;
            if (j.Contains("\"treeLight\":true"))
            {
                m.EnableKeyword("_FL_TREE");   // patchMaterial 'tree' + patchConiferLight
                foreach (var u in new[] { "uTreeSun", "uTreeRimCol", "uTreeGrad", "uTreeTip" }) { var v = PatchVal(j, u); if (v != null) m.SetVector(u, new Vector4(v[0], v[1], v[2], 0)); }
                var w = PatchVal(j, "uTreeWrap"); if (w != null) m.SetFloat("uTreeWrap", w[0]);
            }
            else if (PatchVal(j, "sway") is float[] sw)
            {
                m.EnableKeyword("_FL_KELP");
                m.SetVector("_Sway", new Vector4(sw[0], sw[1], sw[2], 0));
            }
            else if (j.Contains("\"caustics\":"))
            {
                m.EnableKeyword("_FL_MOSS");
                foreach (var u in new[] { "uMossA", "uMossB", "uCauT", "uCauS", "uMossRamp" })
                {
                    var v = PatchVal(j, u); if (v == null) continue;
                    m.SetVector(u, new Vector4(v[0], v[1], v.Length > 2 ? v[2] : 0, v.Length > 3 ? v[3] : 0));
                }
                var c = PatchVal(j, "uMossCover"); if (c != null) m.SetFloat("uMossCover", c[0]);
            }
            if (Landmarks) LandmarkMat(m, j);
            arr[index] = m; _mats.Add(m);
            return m;
        }

        // landmarks: maps with their uv matrices, the contact AO, scene fog, no curvature, unifyMaterial under Firewatch
        void LandmarkMat(Material m, string j)
        {
            m.SetFloat("_SceneFog", 1); m.SetFloat("_Curve", 0); m.SetFloat("_FwLandmark", 1);
            m.SetFloat("uLightScale", 1);   // the pines: patchConiferLight only (no FS_LIGHTSCALE, haze or terrain fog)
            void Map(string key, string tex, string r0, string r1)
            {
                var v = PatchVal(j, key); if (v == null || v.Length < 10) return;
                m.SetTexture(tex, Tex((int)v[0]));
                m.SetVector(r0, new Vector4(v[1], v[4], v[7], 0));   // three's column-major uvTransform rows
                m.SetVector(r1, new Vector4(v[2], v[5], v[8], 0));
            }
            Map("map", "_Map", "_MapUv0", "_MapUv1");
            Map("emissiveMap", "_EmissiveMap", "_EmUv0", "_EmUv1");
            Map("roughnessMap", "_RMMap", "_RmUv0", "_RmUv1");   // metalnessMap is the same rm texture (landmarks.js rmMaps)
            var ao = PatchVal(j, "tex");
            if (ao != null && j.Contains("\"contactAO\""))
            {
                m.SetTexture("_AOTex", Tex((int)ao[0]));
                var box = PatchVal(j, "box"); if (box != null) m.SetVector("_AOBox", new Vector4(box[0], box[1], box[2], box[3]));
                var dr = PatchVal(j, "direct"); if (dr != null) m.SetFloat("_AODirect", dr[0]);
            }
        }

        /// <summary>A number or array from the material's bake JSON (its patch uniforms, sway); null when absent.</summary>
        static float[] PatchVal(string json, string name)
        {
            var mt = System.Text.RegularExpressions.Regex.Match(json, "\"" + name + "\":(\\[[^\\]]*\\]|-?[0-9.eE+-]+)");
            if (!mt.Success) return null;
            var parts = mt.Groups[1].Value.Trim('[', ']').Split(',');
            var f = new float[parts.Length];
            for (int i = 0; i < parts.Length; i++) f[i] = float.Parse(parts[i], System.Globalization.CultureInfo.InvariantCulture);
            return f;
        }

        /// <summary>terrain.js applyMode + app.js setTimeOfDay: ground / tree colour tint (night 0.8, 0.9, 1.05; day
        /// white); the tree's haze / fog / light-scale uniforms per mode (TerrainLookData, atmosphere.js's fog by day).
        /// Underwater materials are not patchMaterial'd: no tint, no light scale.</summary>
        void ApplyMode()
        {
            _appliedDay = day;
            var table = day ? TerrainLookData.GroundDay : TerrainLookData.GroundNight;
            for (int i = 0; i < Bake.Materials.Count; i++)
            {
                var info = Bake.Materials[i];
                bool tinted = info.key != null && info.key.StartsWith("cda-terrain-");
                var c = tinted ? (day ? new Color(1, 1, 1) : new Color(0.8f, 0.9f, 1.05f)) : new Color(info.color[0], info.color[1], info.color[2]);
                foreach (var m in new[] { _plain[i], _inst[i] })
                {
                    if (m == null) continue;
                    m.SetVector("_BaseColor", new Vector4(c.r, c.g, c.b, 1));   // linear already: SetColor would linearise again
                    m.SetFloat("_LightScale", 1f);
                    if (Landmarks)
                    {   // applyMode: window / lamp emissive intensity by mode
                        var em = PatchVal(info.json, "emissive");
                        var ei = PatchVal(info.json, day ? "emissiveIntensity" : "emissiveIntensityNight");
                        float k = ei != null ? ei[0] : 0;
                        m.SetVector("_Emissive", em != null ? new Vector4(em[0] * k, em[1] * k, em[2] * k, 0) : Vector4.zero);
                    }
                    if (!tinted) continue;
                    foreach (var e in table)
                    {
                        if (e.Kind == EnvLookData.K.Float) m.SetFloat(e.Name, e.V[0]);
                        else if (e.Kind == EnvLookData.K.Vector) m.SetVector(e.Name, new Vector4(e.V[0], e.V[1], e.V[2], e.V[3]));
                    }
                    if (day)
                    {
                        var fc = EnvLookData.AtmFogColor;
                        m.SetVector("uFogColor", new Vector4(fc[0], fc[1], fc[2], 0));
                        m.SetFloat("uFogDensity", EnvLookData.AtmFogDensity);
                        var fw = environment != null ? environment.Firewatch : null;
                        if (fw != null && fw.TerrainDayFog(out var fwc, out var fwd)) { m.SetVector("uFogColor", fwc); m.SetFloat("uFogDensity", fwd); }
                    }
                }
            }
        }

        void Update()
        {
            if (Bake == null) return;
            if (Landmarks) UpdateLandmarks();
            if (environment != null)
            {
                day = environment.Day;
                if (environment.WaterMaterial != null)
                {
                    var md = environment.WaterMaterial.GetVector("uMoonDir");   // env's moon / sun direction (web frame)
                    var sun = new Vector4(md.x, md.y, md.z, 0).normalized;
                    foreach (var m in _mats) { m.SetVector("uTreeSun", sun); m.SetVector("uFogSunDir", sun); }
                }
            }
            if (_appliedDay != day) ApplyMode();
            if (!day && _lightsMat != null)   // applyMode: lightsPoints.visible = night
            {
                foreach (var e in TerrainLookData.GroundNight) if (e.Name == "uHazeDensity") _lightsMat.SetFloat("uHazeDensity", e.V[0]);   // shares U.uHazeDensity
                var lp = new RenderParams(_lightsMat) { worldBounds = _lightBounds, layer = gameObject.layer, shadowCastingMode = ShadowCastingMode.Off, receiveShadows = false };
                Graphics.RenderPrimitives(lp, MeshTopology.Triangles, _lightCount * 6);
            }
            foreach (var b in _batches)
            {
                if ((b.nightOnly && day) || b.hidden) continue;
                var rp = new RenderParams(b.mat) { worldBounds = b.bounds, matProps = b.mpb, shadowCastingMode = b.cast, receiveShadows = b.receive, layer = b.layer };
                Graphics.RenderMeshPrimitives(rp, b.mesh, 0, b.count);
            }
        }

        // landmarks.js update(): props past hideBeyond (horizontal, from the bounding sphere's edge) hidden; applyMode:
        // the glows and the accent lights by night
        void UpdateLandmarks()
        {
            var cam = Camera.main;
            if (cam != null)
            {
                var cp = cam.transform.position;
                float Dist(Vector3 c, float r) => new Vector2(cp.x - c.x, cp.z - c.z).magnitude - r;
                foreach (var b in _batches) b.hidden = b.hideBeyond > 0 && Dist(b.bsCentre, b.bsRadius) >= b.hideBeyond;
                foreach (var u in _culled) u.r.enabled = !(u.nightOnly && day) && !(u.hideBeyond > 0 && Dist(u.c, u.radius) >= u.hideBeyond);
            }
            foreach (var (l, dI, nI) in _accents) { l.intensity = day ? dI : nI; l.enabled = l.intensity > 0; }
            if (!day && _glowMat != null && _glowCount > 0)
            {
                var gp = new RenderParams(_glowMat) { worldBounds = _glowBounds, layer = gameObject.layer, shadowCastingMode = ShadowCastingMode.Off, receiveShadows = false };
                Graphics.RenderPrimitives(gp, MeshTopology.Triangles, _glowCount * 6);
            }
        }

        void OnDestroy()
        {
            _glows?.Release();
            foreach (var t in _texs) Destroy(t);
            foreach (var b in _batches) { b.m?.Release(); b.c?.Release(); b.k?.Release(); }
            _lights?.Release();
            foreach (var m in _mats) Destroy(m);
            foreach (var m in _meshes) Destroy(m);
        }
    }
}
