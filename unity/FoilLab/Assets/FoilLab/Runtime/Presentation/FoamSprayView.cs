// FoamSprayView.cs — draws wake.js's foam trails (FoamTrails -> FoamTrails.shader ribbon mesh) and fine foil spray
// (FoilSpray -> FineSpray.shader, four vertices per droplet). EnvironmentView owns it; the CPU halves are fed by
// WaterUniformDriver. Vertex data is web-frame world space (the shaders use it as is), so the meshes stay at the
// origin with huge bounds, as three's frustumCulled = false. Arrays are allocated once.
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class FoamSprayView : System.IDisposable
    {
        public readonly FoamTrails Trails;
        public readonly FoilSpray Spray;
        public readonly Material TrailMaterial, SprayMaterial;

        readonly Mesh _trailMesh, _sprayMesh;
        readonly GameObject _trailGo, _sprayGo;
        readonly Renderer _sprayR;
        readonly Vector3[] _tPos; readonly Vector4[] _tA, _tB;
        readonly Vector3[] _sPos, _sVel; readonly Vector4[] _sPrm;
        const MeshUpdateFlags Quiet = MeshUpdateFlags.DontRecalculateBounds | MeshUpdateFlags.DontValidateIndices | MeshUpdateFlags.DontNotifyMeshUsers;
        static readonly Bounds Huge = new Bounds(Vector3.zero, Vector3.one * 2e5f);

        public FoamSprayView(Transform parent, bool small, Shader trailShader, Shader sprayShader, int seed)
        {
            // wake.js draws Math.random for trail seeds and droplets; any uniform source is the same distribution
            var rng = new Mulberry32((uint)seed);
            Trails = new FoamTrails(small, rng, EnvLookData.FoamKelvin, EnvLookData.FoamHullWMax, EnvLookData.FoamStrutWMax);
            Spray = new FoilSpray(small, rng, EnvLookData.SprayRate);
            TrailMaterial = new Material(trailShader) { name = "FoilLab Foam Trails (runtime)" };
            SprayMaterial = new Material(sprayShader) { name = "FoilLab Fine Spray (runtime)" };

            int nv = Trails.NV;
            _tPos = new Vector3[nv]; _tA = new Vector4[nv]; _tB = new Vector4[nv];
            _trailMesh = new Mesh { name = "FoilLab Foam Trails", indexFormat = nv >= 65536 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            _trailMesh.MarkDynamic();
            _trailMesh.bounds = Huge;
            _trailGo = MakeObject(parent, "FoamTrails", _trailMesh, TrailMaterial, out _);

            int m = Spray.Max;
            _sPos = new Vector3[m * 4]; _sVel = new Vector3[m * 4]; _sPrm = new Vector4[m * 4];
            var corner = new Vector2[m * 4];
            var idx = new int[m * 6];
            for (int i = 0; i < m; i++)
            {
                corner[i * 4] = new Vector2(-1, -1); corner[i * 4 + 1] = new Vector2(1, -1);
                corner[i * 4 + 2] = new Vector2(1, 1); corner[i * 4 + 3] = new Vector2(-1, 1);
                int b = i * 4;
                idx[i * 6] = b; idx[i * 6 + 1] = b + 1; idx[i * 6 + 2] = b + 2; idx[i * 6 + 3] = b; idx[i * 6 + 4] = b + 2; idx[i * 6 + 5] = b + 3;
            }
            _sprayMesh = new Mesh { name = "FoilLab Fine Spray", indexFormat = m * 4 >= 65536 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            _sprayMesh.MarkDynamic();
            CopySpray(0, m - 1);
            _sprayMesh.SetVertices(_sPos);
            _sprayMesh.SetUVs(0, _sVel); _sprayMesh.SetUVs(1, _sPrm); _sprayMesh.SetUVs(2, corner);
            _sprayMesh.SetIndices(idx, MeshTopology.Triangles, 0, false);
            _sprayMesh.bounds = Huge;
            _sprayGo = MakeObject(parent, "FineSpray", _sprayMesh, SprayMaterial, out _sprayR);
        }

        static GameObject MakeObject(Transform parent, string name, Mesh mesh, Material mat, out Renderer r)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
            mr.lightProbeUsage = LightProbeUsage.Off;
            mr.reflectionProbeUsage = ReflectionProbeUsage.Off;
            r = mr;
            return go;
        }

        void CopySpray(int lo, int hi)
        {
            var s = Spray;
            for (int i = lo; i <= hi; i++)
            {
                var p = new Vector3(s.Pos[i * 3], s.Pos[i * 3 + 1], s.Pos[i * 3 + 2]);
                var v = new Vector3(s.Vel[i * 3], s.Vel[i * 3 + 1], s.Vel[i * 3 + 2]);
                var q = new Vector4(s.Prm[i * 4], s.Prm[i * 4 + 1], s.Prm[i * 4 + 2], s.Prm[i * 4 + 3]);
                for (int c = 0; c < 4; c++) { _sPos[i * 4 + c] = p; _sVel[i * 4 + c] = v; _sPrm[i * 4 + c] = q; }
            }
        }

        /// <summary>After WaterUniformDriver.Update: upload this frame's ribbon and new droplets, set the clocks.</summary>
        public void Push(WaterUniformDriver d, Vector4[] waveA, Vector4[] waveB, Camera cam)
        {
            var tr = Trails;
            int n = tr.Vertices;
            for (int v = 0; v < n; v++)
            {
                _tPos[v] = new Vector3(tr.Pos[v * 3], tr.Pos[v * 3 + 1], tr.Pos[v * 3 + 2]);
                _tA[v] = new Vector4(tr.A[v * 4], tr.A[v * 4 + 1], tr.A[v * 4 + 2], tr.A[v * 4 + 3]);
                _tB[v] = new Vector4(tr.B[v * 4], tr.B[v * 4 + 1], tr.B[v * 4 + 2], tr.B[v * 4 + 3]);
            }
            _trailMesh.SetIndices(tr.Idx, 0, 0, MeshTopology.Triangles, 0, false);   // drop old indices before shrinking
            _trailMesh.SetVertices(_tPos, 0, n, Quiet);
            _trailMesh.SetUVs(0, _tA, 0, n, Quiet);
            _trailMesh.SetUVs(1, _tB, 0, n, Quiet);
            _trailMesh.SetIndices(tr.Idx, 0, tr.Indices, MeshTopology.Triangles, 0, false);
            _trailMesh.bounds = Huge;

            var t = TrailMaterial;
            t.SetFloat("uTime", (float)d.Time);
            t.SetVectorArray("uWaveA", waveA); t.SetVectorArray("uWaveB", waveB);
            t.SetVector("uDrift", new Vector4((float)d.FoamDriftX, (float)d.FoamDriftZ, 0, 0));

            var s = Spray;
            if (s.DirtyHi >= 0)
            {
                CopySpray(s.DirtyLo, s.DirtyHi);
                _sprayMesh.SetVertices(_sPos, 0, _sPos.Length, Quiet);
                _sprayMesh.SetUVs(0, _sVel, 0, _sVel.Length, Quiet);
                _sprayMesh.SetUVs(1, _sPrm, 0, _sPrm.Length, Quiet);
                s.DirtyLo = int.MaxValue; s.DirtyHi = -1;
            }
            _sprayR.enabled = s.Visible;
            SprayMaterial.SetFloat("uTime", (float)d.Time);
            if (cam != null) SprayMaterial.SetFloat("uScale", cam.pixelHeight * 0.5f);   // drawing-buffer height / 2
        }

        public void Dispose()
        {
            Object.Destroy(_trailGo); Object.Destroy(_sprayGo);
            Object.Destroy(_trailMesh); Object.Destroy(_sprayMesh);
            Object.Destroy(TrailMaterial); Object.Destroy(SprayMaterial);
        }
    }
}
