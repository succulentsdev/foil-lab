// BoatBakeView.cs — boat.js's static Hobie 14 Turbo geometry in Unity (phase 6a): the two vertex-coloured hulls, the tramp and
// the merged crossbar / casting / fitting meshes, as unity/tools/extract_boat.mjs baked them from createBoat({merge:true})
// (Data/Baked/boat/boat-hobie.bytes, fltb v2, the Hobie14Turbo root's direct children that createBoat's own `dynamic` set
// does not move). Like BoatDebugView they are posed from the runner's interpolated pose; put this component on the same GameObject; the debug view
// then leaves its stand-in hull out (it still draws mast, sails, foils, rudders and the crew's CG until their phases land).
// Only for the Hobie: any other boat class hides the bake and the debug hull comes back.
// Differences: boat.js's per-material shader patches (waterline wet band, bounce light, warm rim, rig fade) are not applied
// yet; materials are FoilLab/BoatLit with the baked colour, roughness, metalness and env intensity.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class BoatBakeView : MonoBehaviour
    {
        [Tooltip("Data/Baked/boat/boat-hobie.bytes (unity/tools/extract_boat.mjs)")] [SerializeField] TextAsset bake;
        [SerializeField] SimRunner runner;
        [SerializeField] Shader boatShader;

        Transform _root;
        readonly List<Mesh> _meshes = new List<Mesh>();
        readonly List<Material> _mats = new List<Material>();

        /// <summary>True while the baked hull stands in for BoatDebugView's: the bake is loaded and the class is the Hobie.</summary>
        public bool ReplacesDebugHull => bake != null && _root != null && _root.gameObject.activeSelf;

        void OnEnable() { if (runner != null) runner.Rebuilt += Refresh; }
        void OnDisable() { if (runner != null) runner.Rebuilt -= Refresh; }
        void Awake() { Build(); }
        void Start() { Refresh(); }

        void OnDestroy()
        {
            foreach (var m in _meshes) if (m != null) Destroy(m);
            foreach (var m in _mats) if (m != null) Destroy(m);
        }

        void LateUpdate()
        {
            // like BoatDebugView, the root is posed from the sim's interpolated pose (this component's own transform stays put)
            if (runner == null || runner.Sim == null || _root == null) return;
            runner.GetInterpolatedPose(out var pos, out var rot);
            _root.SetPositionAndRotation(pos, rot);
        }

        void Refresh()
        {
            bool hobie = runner != null && runner.Sim != null && runner.Sim.Boat.Id == "hobie";
            if (_root != null) _root.gameObject.SetActive(hobie);
            var dbg = GetComponent<BoatDebugView>();
            if (dbg != null) dbg.RebuildIfNeeded();   // its hull follows ReplacesDebugHull
        }

        void Build()
        {
            if (bake == null) { Debug.LogWarning("BoatBakeView: assign the boat bake (Data/Baked/boat/boat-hobie.bytes)"); return; }
            var shader = boatShader != null ? boatShader : Shader.Find("FoilLab/BoatLit");
            var B = TerrainBake.Read(bake.bytes, j => JsonUtility.FromJson<TerrainBake.MaterialInfo>(j));
            _root = new GameObject("BoatBake").transform;
            _root.SetParent(transform, false);
            var mats = new Material[B.Materials.Count];
            foreach (var e in B.Meshes)
            {
                var go = new GameObject(e.Name);
                go.transform.SetParent(_root, false);
                go.AddComponent<MeshFilter>().sharedMesh = BuildMesh(e);
                var mr = go.AddComponent<MeshRenderer>();
                mr.sharedMaterial = mats[e.Material] ?? (mats[e.Material] = Mat(shader, B.Materials[e.Material]));
                mr.shadowCastingMode = (e.Flags & TerrainBake.Flags.CastShadow) != 0 ? ShadowCastingMode.On : ShadowCastingMode.Off;
                mr.receiveShadows = (e.Flags & TerrainBake.Flags.ReceiveShadow) != 0;
            }
        }

        Material Mat(Shader shader, TerrainBake.MaterialInfo info)
        {
            var m = new Material(shader) { name = "boat " + info.type };
            m.SetVector("_BaseColor", new Vector4(info.color[0], info.color[1], info.color[2], 1));   // linear already
            m.SetFloat("_Roughness", info.roughness);
            m.SetFloat("_Metalness", info.metalness);
            m.SetFloat("_EnvIntensity", info.envMapIntensity);
            m.SetFloat("_VertexColors", info.vertexColors ? 1 : 0);
            m.SetFloat("_Cull", (float)(info.side == 2 ? CullMode.Off : info.side == 1 ? CullMode.Front : CullMode.Back));
            _mats.Add(m);
            return m;
        }

        /// <summary>The baked mesh in the sim's right-handed boat frame (+x bow, +y up, +z starboard) with its bake matrix applied,
        /// then z mirrored and the winding reversed (SimToUnity). Normals take the matrix's 3x3 (rigid or uniform scale).</summary>
        Mesh BuildMesh(TerrainBake.MeshEntry e)
        {
            var P = e.Get("position").Floats; var nrm = e.Get("normal")?.Floats; var uv = e.Get("uv")?.Floats; var col = e.Get("color")?.Floats;
            int n = P.Length / 3; var M = e.Matrix;   // column-major
            var v = new Vector3[n]; var nv = nrm != null ? new Vector3[n] : null;
            for (int i = 0; i < n; i++)
            {
                float x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
                float wx = M[0] * x + M[4] * y + M[8] * z + M[12], wy = M[1] * x + M[5] * y + M[9] * z + M[13], wz = M[2] * x + M[6] * y + M[10] * z + M[14];
                v[i] = new Vector3(wx, wy, -wz);
                if (nv != null)
                {
                    float nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
                    var w = new Vector3(M[0] * nx + M[4] * ny + M[8] * nz, M[1] * nx + M[5] * ny + M[9] * nz, -(M[2] * nx + M[6] * ny + M[10] * nz));
                    nv[i] = w.normalized;
                }
            }
            var mesh = new Mesh { name = e.Name };
            if (n > 65535) mesh.indexFormat = IndexFormat.UInt32;
            mesh.vertices = v;
            if (nv != null) mesh.normals = nv;
            if (uv != null) { var u = new Vector2[n]; for (int i = 0; i < n; i++) u[i] = new Vector2(uv[i * 2], uv[i * 2 + 1]); mesh.uv = u; }
            if (col != null) { var c = new Color[n]; for (int i = 0; i < n; i++) c[i] = new Color(col[i * 3], col[i * 3 + 1], col[i * 3 + 2], 1); mesh.colors = c; }   // three's vertex colours are linear
            int[] tri;
            if (e.Index != null) { tri = new int[e.Index.Length]; for (int i = 0; i < tri.Length; i++) tri[i] = (int)e.Index[i]; }
            else { tri = new int[n]; for (int i = 0; i < n; i++) tri[i] = i; }
            SimToUnity.FlipWinding(tri);
            mesh.SetTriangles(tri, 0, true);
            if (nv == null) mesh.RecalculateNormals();
            _meshes.Add(mesh);
            return mesh;
        }
    }
}
