// TerrainGroundView.cs — loads the terrain ground baked from terrain.js (unity/tools/bake_terrain.mjs: the real
// createTerrain() run in Node, checked equal to what Chrome builds on the live site) and draws it with
// TerrainGround.shader: the DEM grid levels terrain.near / mid / far (with skirts), the sloping lake bed and the far bed.
// Converts the web frame to Unity's (z mirrored, winding flipped). Shadow flags follow terrain.js (near casts and
// receives; the rest neither). EnvironmentView owns it.
using System.IO;
using System.IO.Compression;
using System.Text;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class TerrainGroundView : System.IDisposable
    {
        public readonly Material Material;
        public int MeshCount { get; private set; }
        readonly GameObject _root;

        public TerrainGroundView(Transform parent, byte[] bakeGz, Shader shader)
        {
            Material = new Material(shader) { name = "FoilLab Terrain Ground (runtime)" };
            _root = new GameObject("TerrainGround");
            _root.transform.SetParent(parent, false);
            using (var gz = new GZipStream(new MemoryStream(bakeGz), CompressionMode.Decompress))
            using (var ms = new MemoryStream())
            {
                gz.CopyTo(ms);
                ms.Position = 0;
                using (var r = new BinaryReader(ms))
                {
                    if (Encoding.ASCII.GetString(r.ReadBytes(4)) != "FLTG") throw new InvalidDataException("not a terrain bake");
                    if (r.ReadUInt32() != 1) throw new InvalidDataException("terrain bake version");
                    uint n = r.ReadUInt32();
                    for (int k = 0; k < n; k++) AddMesh(r);
                }
            }
        }

        void AddMesh(BinaryReader r)
        {
            string name = Encoding.UTF8.GetString(r.ReadBytes(r.ReadUInt16()));
            byte flags = r.ReadByte();
            int nv = (int)r.ReadUInt32(), ni = (int)r.ReadUInt32();
            var pos = new Vector3[nv]; var nor = new Vector3[nv]; var col = new Color[nv]; var det = new Vector2[nv];
            for (int i = 0; i < nv; i++) pos[i] = new Vector3(r.ReadSingle(), r.ReadSingle(), -r.ReadSingle());   // web -> Unity: z mirrored
            for (int i = 0; i < nv; i++) nor[i] = new Vector3(r.ReadSingle(), r.ReadSingle(), -r.ReadSingle());
            for (int i = 0; i < nv; i++) col[i] = new Color(r.ReadSingle(), r.ReadSingle(), r.ReadSingle(), 1);
            for (int i = 0; i < nv; i++) det[i] = new Vector2(r.ReadSingle(), 0);                               // aDetail (3b-3b-2)
            var idx = new int[ni];
            for (int i = 0; i < ni; i += 3) { idx[i] = (int)r.ReadUInt32(); idx[i + 2] = (int)r.ReadUInt32(); idx[i + 1] = (int)r.ReadUInt32(); }   // mirrored: flip winding

            var mesh = new Mesh { name = name, indexFormat = nv > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            mesh.SetVertices(pos); mesh.SetNormals(nor); mesh.SetColors(col); mesh.SetUVs(0, det);
            mesh.SetIndices(idx, MeshTopology.Triangles, 0, true);
            var go = new GameObject(name);
            go.transform.SetParent(_root.transform, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = Material;
            mr.shadowCastingMode = (flags & 1) != 0 ? ShadowCastingMode.On : ShadowCastingMode.Off;
            mr.receiveShadows = (flags & 2) != 0;
            MeshCount++;
        }

        public void Dispose()
        {
            if (_root != null)
            {
                foreach (var f in _root.GetComponentsInChildren<MeshFilter>()) Object.Destroy(f.sharedMesh);
                Object.Destroy(_root);
            }
            Object.Destroy(Material);
        }
    }
}
