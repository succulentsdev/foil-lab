// FwClouds.cs — clouds.js makeClouds in Unity: the cumulus field (four layers of clusters: horizon cumulus, the wide-sky
// field, high stratocumulus, cirrus) rebuilt from Generated/CloudData.cs (unity/tools/extract_fw.mjs recorded the lobes
// makeClouds generated with its seeded rng), vertices exactly as addCloud() makes them: each lobe a lumpy scaled unit
// icosahedron (three's, detail 2, or 1 for lite on phones), flat-bottomed, aH = height / the cloud's top. One mesh per
// cluster, drifting east on one wind and wrapping across its layer (update). Meshes are built in the web frame then
// mirrored in z with the winding reversed, as TerrainView does. Drawn with FoilLab/FwClouds (no shadows).
// Occluders: CLOUD_U, the bounding ellipsoids of the first CLOUD_MAX low / mid cumulus clusters, which godrays.js
// tests along the sun ray so a cloud crossing the sun breaks the shafts (Godrays.cs, Godrays.shader).
using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public static class FwClouds
    {
        public static int ClusterCount => CloudData.CloudStart.Length - 1;

        static double Lumps(double x, double y, double z, double k) =>
            Math.Sin(x * 3.1 + k) * Math.Sin(y * 2.7 + k * 1.7) * Math.Sin(z * 3.3 + k * 0.6);

        /// <summary>One cluster's vertices in the web frame (non-indexed triangles, as three's): position, normal, aH.</summary>
        public static void BuildCluster(int cluster, bool lite, out float[] pos, out float[] nrm, out float[] aH)
        {
            var unit = lite ? CloudData.UnitLite : CloudData.UnitHigh;
            int c0 = CloudData.CloudStart[cluster], c1 = CloudData.CloudStart[cluster + 1], nv = 0;
            for (int c = c0; c < c1; c++) nv += (int)CloudData.Clouds[c * 6 + 5] * unit.Length / 3;
            pos = new float[nv * 3]; nrm = new float[nv * 3]; aH = new float[nv];
            var ys = new double[nv];
            int o = 0;
            for (int c = c0; c < c1; c++)
            {
                double ox = CloudData.Clouds[c * 6], oy = CloudData.Clouds[c * 6 + 1], oz = CloudData.Clouds[c * 6 + 2], seed = CloudData.Clouds[c * 6 + 3];
                int l0 = (int)CloudData.Clouds[c * 6 + 4], ln = (int)CloudData.Clouds[c * 6 + 5], start = o;
                double top = 1;
                for (int li = 0; li < ln; li++)
                {
                    int b = (l0 + li) * 6;
                    double cx = CloudData.Lobes[b], cy = CloudData.Lobes[b + 1], cz = CloudData.Lobes[b + 2];
                    double rx = CloudData.Lobes[b + 3], ry = CloudData.Lobes[b + 4], rz = CloudData.Lobes[b + 5], k = seed + li * 1.37;
                    for (int v = 0; v < unit.Length; v += 3)
                    {
                        double ux = unit[v], uy = unit[v + 1], uz = unit[v + 2];
                        double s = 1 + 0.12 * Lumps(ux, uy, uz, k);                // lumps sculpt organic silhouette
                        double x = cx + ux * rx * s, y = cy + uy * ry * s, z = cz + uz * rz * s;
                        double nx = ux / rx, ny = uy / ry, nz = uz / rz;
                        if (y < 0) { y = 0; nx *= 0.15; nz *= 0.15; ny = -Math.Abs(ny) - 1 / ry; }   // flat bottom
                        double nl = Math.Sqrt(nx * nx + ny * ny + nz * nz); if (nl == 0) nl = 1;
                        pos[o * 3] = (float)(ox + x); pos[o * 3 + 1] = (float)(oy + y); pos[o * 3 + 2] = (float)(oz + z);
                        nrm[o * 3] = (float)(nx / nl); nrm[o * 3 + 1] = (float)(ny / nl); nrm[o * 3 + 2] = (float)(nz / nl);
                        ys[o] = oy + y;
                        top = Math.Max(top, y);
                        o++;
                    }
                }
                for (int i = start; i < o; i++) aH[i] = (float)((ys[i] - oy) / top);
            }
        }

        /// <summary>clouds.js update(t): the cluster's position (web frame) after drifting t seconds.</summary>
        public static Vector3d ClusterPosition(int cluster, double t)
        {
            var k = CloudData.Clusters;
            double e = k[cluster * 5], n = k[cluster * 5 + 1], bse = k[cluster * 5 + 2], er = k[cluster * 5 + 3], speed = k[cluster * 5 + 4];
            double span = 2 * er, s = (((e + er + speed * t) % span) + span) % span - er;
            var A = CloudData.Anchor; var N = CloudData.North; var E = CloudData.East;
            return new Vector3d(A[0] + N[0] * n + E[0] * s, bse, A[2] + N[2] * n + E[2] * s);
        }

        /// <summary>CLOUD_U for occluder slot i after update(t): centre (web frame) + opacity 0.9, radii. False past the list.</summary>
        public static bool Occluder(int slot, bool lite, double t, out Vector3d centre, out Vector3d radii)
        {
            centre = radii = default;
            int seen = 0;
            for (int i = 0; i < ClusterCount && seen < CloudData.CloudMax; i++)
            {
                var o = CloudData.Occluders;
                if (o[i * 6] < 0.5) continue;
                if (seen++ != slot) continue;
                double cx = o[i * 6 + 1], hx = o[i * 6 + 2], depth = o[i * 6 + 3], top = o[i * 6 + 4 + (lite ? 1 : 0)];
                var p = ClusterPosition(i, t);
                centre = new Vector3d(p.x + cx, p.y + top * 0.42, p.z);
                radii = new Vector3d(hx * 0.9, top * 0.5, depth * 0.9);
                return true;
            }
            return false;
        }

        public readonly struct Vector3d
        {
            public readonly double x, y, z;
            public Vector3d(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        }

        /// <summary>The cluster as a Unity mesh: z mirrored, winding reversed, aH in uv.x.</summary>
        public static Mesh BuildMesh(int cluster, bool lite)
        {
            BuildCluster(cluster, lite, out var p, out var nr, out var h);
            int n = h.Length;
            var vs = new Vector3[n]; var ns = new Vector3[n]; var uv = new Vector2[n]; var idx = new int[n];
            for (int i = 0; i < n; i++)
            {
                vs[i] = new Vector3(p[i * 3], p[i * 3 + 1], -p[i * 3 + 2]);
                ns[i] = new Vector3(nr[i * 3], nr[i * 3 + 1], -nr[i * 3 + 2]);
                uv[i] = new Vector2(h[i], 0);
            }
            for (int t = 0; t < n; t += 3) { idx[t] = t; idx[t + 1] = t + 2; idx[t + 2] = t + 1; }
            var m = new Mesh { name = "fw.cloud " + cluster, indexFormat = n > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            m.vertices = vs; m.normals = ns; m.uv = uv;
            m.SetIndices(idx, MeshTopology.Triangles, 0);
            m.RecalculateBounds();
            return m;
        }
    }

    /// <summary>The drawn field: one child per cluster under the FirewatchView, moved every frame.</summary>
    internal sealed class FwCloudField
    {
        readonly Transform[] _t; readonly MeshRenderer[] _r; readonly Mesh[] _m;
        public readonly bool Lite;

        public FwCloudField(Transform parent, Material mat, bool lite, int layer)
        {
            Lite = lite;
            int n = FwClouds.ClusterCount;
            _t = new Transform[n]; _r = new MeshRenderer[n]; _m = new Mesh[n];
            for (int i = 0; i < n; i++)
            {
                var go = new GameObject("fw.cloud " + i) { layer = layer };
                go.transform.SetParent(parent, false);
                _m[i] = FwClouds.BuildMesh(i, lite);
                go.AddComponent<MeshFilter>().sharedMesh = _m[i];
                var r = go.AddComponent<MeshRenderer>();
                r.sharedMaterial = mat;
                r.shadowCastingMode = ShadowCastingMode.Off;
                r.receiveShadows = false;
                _t[i] = go.transform; _r[i] = r;
            }
        }

        public void Update(double timeSec, bool visible)
        {
            for (int i = 0; i < _t.Length; i++)
            {
                _r[i].enabled = visible;
                if (!visible) continue;
                var p = FwClouds.ClusterPosition(i, timeSec);
                _t[i].position = new Vector3((float)p.x, (float)p.y, (float)-p.z);
            }
        }

        /// <summary>The godrays' CLOUD_U in the Unity frame (z mirrored; the ellipsoids are axis-aligned): xyz centre, w
        /// opacity 0.9; radii. Returns how many (uCloudN): 0 while the clouds are hidden.</summary>
        public int Occluders(double timeSec, bool visible, Vector4[] c, Vector4[] r)
        {
            if (!visible) return 0;
            int n = 0;
            while (n < c.Length && FwClouds.Occluder(n, Lite, timeSec, out var ce, out var ra))
            {
                c[n] = new Vector4((float)ce.x, (float)ce.y, (float)-ce.z, 0.9f);
                r[n] = new Vector4((float)ra.x, (float)ra.y, (float)ra.z, 0);
                n++;
            }
            return n;
        }

        public void Destroy()
        {
            for (int i = 0; i < _t.Length; i++)
            {
                if (_t[i] != null) UnityEngine.Object.Destroy(_t[i].gameObject);
                if (_m[i] != null) UnityEngine.Object.Destroy(_m[i]);
            }
        }
    }
}
