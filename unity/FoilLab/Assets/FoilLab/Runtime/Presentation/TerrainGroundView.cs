// TerrainGroundView.cs — loads the terrain ground baked from terrain.js (unity/tools/bake_terrain.mjs: the real
// createTerrain() run in Node, checked equal to what Chrome builds on the live site) and draws it with
// TerrainGround.shader (terrain.js's ground patches, converted): the DEM grid levels terrain.near / mid / far (with skirts), the sloping lake bed and the far bed.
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

        /// <summary>terrain.js applyMode + app.js setTimeOfDay on the ground material: the uniform table for the mode
        /// (TerrainLookData), atmosphere.js's fog by day (setFog), the night tint and light scale, the shore field.</summary>
        public void ApplyLook(bool day, Texture shoreField, bool lite, FirewatchView fw = null)
        {
            foreach (var e in day ? TerrainLookData.GroundDay : TerrainLookData.GroundNight)
            {
                var v = e.V;
                if (e.Kind == EnvLookData.K.Float) Material.SetFloat(e.Name, v[0]);
                else if (e.Kind == EnvLookData.K.Vector) Material.SetVector(e.Name, new Vector4(v[0], v[1], v[2], v[3]));
            }
            if (day)
            {
                var fc = EnvLookData.AtmFogColor;
                Material.SetVector("uFogColor", new Vector4(fc[0], fc[1], fc[2], 0));
                Material.SetFloat("uFogDensity", EnvLookData.AtmFogDensity);
                if (fw != null && fw.TerrainDayFog(out var fwc, out var fwd)) { Material.SetVector("uFogColor", fwc); Material.SetFloat("uFogDensity", fwd); }
            }
            var t = day ? new[] { 1f, 1f, 1f } : TerrainLookData.NightTint;
            Material.SetVector("diffuse", new Vector4(t[0], t[1], t[2], 0));   // linear, as three's material.color
            if (shoreField != null) Material.SetTexture("uShoreField", shoreField);
            if (lite) { Material.EnableKeyword("_FL_GROUND_LITE"); Material.SetFloat("uGroundFar", TerrainLookData.GroundFarLow); }
            else Material.DisableKeyword("_FL_GROUND_LITE");
        }

        /// <summary>terrain.js loadBakedOrtho: the aerial albedo JPGs (sRGB, flipY false: row 0 at v = 0, along +z).</summary>
        public void SetOrtho(byte[] nearJpg, byte[] midJpg)
        {
            var near = nearJpg != null ? LoadOrtho(nearJpg, "FoilLab Ortho Near") : null;
            var mid = midJpg != null ? LoadOrtho(midJpg, "FoilLab Ortho Mid") : null;
            if (near != null) Material.SetTexture("uOrthoNear", near);
            if (mid != null) Material.SetTexture("uOrthoMid", mid);
            Material.SetFloat("uOrthoOn", near != null || mid != null ? 1 : 0);
            _ortho = new[] { near, mid };
        }
        Texture2D[] _ortho;

        static Texture2D LoadOrtho(byte[] jpg, string name)
        {
            var t = new Texture2D(2, 2, TextureFormat.RGBA32, false, false) { name = name };   // sRGB: sampled as linear, as three's SRGBColorSpace
            if (!ImageConversion.LoadImage(t, jpg, false)) { Object.Destroy(t); return null; }
            int w = t.width, h = t.height;
            var px = t.GetPixels32(); var o = new Color32[px.Length];
            for (int j = 0; j < h; j++) System.Array.Copy(px, (h - 1 - j) * w, o, j * w, w);   // Unity row 0 = bottom: flip to the file's order
            t.SetPixels32(o);
            t.wrapMode = TextureWrapMode.Clamp; t.filterMode = FilterMode.Bilinear; t.anisoLevel = 4;
            t.Apply(false, true);
            return t;
        }

        /// <summary>uFogSunDir (TREE_LIGHT.uTreeSun): toward the sun, web frame.</summary>
        public void SetSun(Vector3 towardSunWeb) => Material.SetVector("uFogSunDir", new Vector4(towardSunWeb.x, towardSunWeb.y, towardSunWeb.z, 0));

        public void Dispose()
        {
            if (_root != null)
            {
                foreach (var f in _root.GetComponentsInChildren<MeshFilter>()) Object.Destroy(f.sharedMesh);
                Object.Destroy(_root);
            }
            if (_ortho != null) foreach (var t in _ortho) if (t != null) Object.Destroy(t);
            Object.Destroy(Material);
        }
    }
}
