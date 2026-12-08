// TerrainView.cs — terrain.js's CdA terrain in Unity: the createTerrain() bake (Data/Baked/terrain/terrain-high.bytes:
// the three DEM grids, lakebed, underwater rocks / kelp / bushes, 56k lidar + procedural trees in culling tiles, the
// ridge tree lines; the ground only with Draw Ground, as TerrainGroundView draws it), drawn with FoilLab/Terrain, and terrain.js's CPU queries (TerrainQueries) from the DEM PNGs.
//
// Frames: the bake is in the web frame. Vertices and normals are mirrored in z with the winding reversed, and every
// matrix M becomes F·M·F (F = diag(1, 1, -1)), so world = F·(web world) as SimToUnity. Put this on an object at the
// origin (terrain.js's group sits at the slide shift, 0 for the CdA course).
// Not drawn yet: terrain.lights (night Points shader) and terrain.uwRockShadows (needs its generated texture): 3b-3b-3b.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class TerrainView : MonoBehaviour
    {
        [Tooltip("Data/Baked/terrain/terrain-high.bytes (unity/tools/extract_terrain.mjs)")] [SerializeField] TextAsset bake;
        [SerializeField] Shader terrainShader;
        [SerializeField] bool day = true;
        [Tooltip("Also draw the DEM grids and lake beds (off: TerrainGroundView / Environment View's Terrain Ground draws them)")]
        [SerializeField] bool drawGround;
        [Tooltip("Data/Baked/cda-near.png.bytes, cda-mid, cda-far (copies of assets/cda-*.png)")]
        [SerializeField] TextAsset demNear, demMid, demFar;
        [Tooltip("Data/Baked/shore-field.png.bytes and shore-sdf.bin.bytes (as on Environment View)")]
        [SerializeField] TextAsset shoreFieldPng, shoreSdf;

        public TerrainQueries Queries { get; private set; }
        public TerrainBake Bake { get; private set; }

        sealed class Batch { public Mesh mesh; public Material mat; public MaterialPropertyBlock mpb; public ComputeBuffer m, c; public int count; public Bounds bounds; public ShadowCastingMode cast; public bool receive; }
        readonly List<Batch> _batches = new List<Batch>();
        readonly List<Material> _mats = new List<Material>();
        readonly List<Mesh> _meshes = new List<Mesh>();
        Material[] _plain, _inst;
        bool _appliedDay;

        static readonly Matrix4x4 F = Matrix4x4.Scale(new Vector3(1, 1, -1));
        static readonly int IdInstM = Shader.PropertyToID("_FlInstMatrix"), IdInstC = Shader.PropertyToID("_FlInstColor");

        void Awake()
        {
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
                if (e.Kind == TerrainBake.Kind.Points || e.Name == "terrain.uwRockShadows") { skipped++; continue; }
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
                    var bt = new Batch { mesh = mesh, mat = Mat(e.Material, true), count = n, bounds = b, mpb = new MaterialPropertyBlock(),
                        m = new ComputeBuffer(n, 64), c = new ComputeBuffer(n, 16),
                        cast = cast ? ShadowCastingMode.On : ShadowCastingMode.Off, receive = receive };
                    bt.m.SetData(M); bt.c.SetData(C);
                    bt.mpb.SetBuffer(IdInstM, bt.m); bt.mpb.SetBuffer(IdInstC, bt.c);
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
                }
            }
            if (skipped > 0) Debug.Log($"TerrainView: {skipped} meshes left for 3b-3b-3b (night lights, rock shadow decals)");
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
            arr[index] = m; _mats.Add(m);
            return m;
        }

        /// <summary>terrain.js applyMode: ground and tree colour tint (night 0.8, 0.9, 1.05; day white) and uLightScale
        /// (night 0.07, day 1). The bake was taken at night, so other materials keep their baked colour.</summary>
        void ApplyMode()
        {
            _appliedDay = day;
            for (int i = 0; i < Bake.Materials.Count; i++)
            {
                var info = Bake.Materials[i];
                bool tinted = info.key != null && info.key.StartsWith("cda-terrain-");
                var c = tinted ? (day ? new Color(1, 1, 1) : new Color(0.8f, 0.9f, 1.05f)) : new Color(info.color[0], info.color[1], info.color[2]);
                foreach (var m in new[] { _plain[i], _inst[i] })
                {
                    if (m == null) continue;
                    m.SetVector("_BaseColor", new Vector4(c.r, c.g, c.b, 1));   // linear already: SetColor would linearise again
                    m.SetFloat("_LightScale", day ? 1f : 0.07f);
                }
            }
        }

        void Update()
        {
            if (Bake == null) return;
            if (_appliedDay != day) ApplyMode();
            foreach (var b in _batches)
            {
                var rp = new RenderParams(b.mat) { worldBounds = b.bounds, matProps = b.mpb, shadowCastingMode = b.cast, receiveShadows = b.receive, layer = gameObject.layer };
                Graphics.RenderMeshPrimitives(rp, b.mesh, 0, b.count);
            }
        }

        void OnDestroy()
        {
            foreach (var b in _batches) { b.m?.Release(); b.c?.Release(); }
            foreach (var m in _mats) Destroy(m);
            foreach (var m in _meshes) Destroy(m);
        }
    }
}
