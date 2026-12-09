// FantasyEffects.cs — runtime.js's wind particles and boat trail for a fantasy map (phase 7d-2b), CPU parts ported line for line: updateParticles (the field on a
// coarse grid round the particle box, bilinear per particle, respawn) and updateTrail (a Kelvin-V ribbon of up to 220 points). Drawn with FoilLab/FantasyParticles
// (quads from a buffer) and FoilLab/FantasyTrail (a dynamic ribbon mesh). Everything here is in the web frame; the shaders mirror z.
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public struct FantasyWind { public float Speed, Direction, Turbulence, Updraft, Drag; }

    [Serializable] public sealed class FantasyParticlesMeta
    {
        public int count = 900; public int color = 0xffffff, color2 = -1; public float size = 1, brightness = 1, rise, speedScale = 1;
        public string shape = "dot"; public bool additive = true; public float[] box, y;
    }
    [Serializable] public sealed class FantasyTrailMeta
    {
        public string mode = "foam"; public int color = 0xffffff, color2 = -1; public float width = 1.2f, life = 9, brightness = 1;
    }

    static class FantasyColor
    {
        // THREE.Color(hex): sRGB hex -> the linear working colour
        public static Vector4 Linear(int hex) { var c = new Color(((hex >> 16) & 255) / 255f, ((hex >> 8) & 255) / 255f, (hex & 255) / 255f).linear; return new Vector4(c.r, c.g, c.b, 1); }
    }

    public sealed class FantasyParticles : IDisposable
    {
        const int PtMax = 2400, G = 9;
        readonly Material _mat; readonly ComputeBuffer _pt, _seed;
        readonly Vector4[] _data = new Vector4[PtMax]; readonly float[] _seeds = new float[PtMax], _rate = new float[PtMax];
        readonly float[] _grid = new float[G * G * 4];
        readonly FantasyParticlesMeta _p; readonly int _count; bool _ready;
        readonly System.Random _rnd = new System.Random(1337);
        readonly Func<float, float, FantasyWind> _field;
        const float KT = 0.514444f;

        public FantasyParticles(Shader shader, FantasyParticlesMeta p, bool low, Func<float, float, FantasyWind> field)
        {
            _p = p ?? new FantasyParticlesMeta(); _field = field;
            _count = Mathf.Min(PtMax, Mathf.RoundToInt(_p.count * (low ? 0.5f : 1f)));
            _mat = new Material(shader) { name = "fantasy particles" };
            _mat.SetVector("uColA", FantasyColor.Linear(_p.color)); _mat.SetVector("uColB", FantasyColor.Linear(_p.color2 >= 0 ? _p.color2 : _p.color));
            _mat.SetFloat("uSize", _p.size); _mat.SetFloat("uBright", _p.brightness);
            _mat.SetFloat("uShape", Array.IndexOf(new[] { "dot", "spark", "flake", "petal", "streak" }, _p.shape) is int i && i >= 0 ? i : 0);
            _mat.SetFloat("_Additive", _p.additive ? 1 : 0);
            _mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha); _mat.SetFloat("_DstBlend", _p.additive ? (float)BlendMode.One : (float)BlendMode.OneMinusSrcAlpha);
            for (int k = 0; k < PtMax; k++) { _seeds[k] = (float)_rnd.NextDouble(); _data[k].w = (float)_rnd.NextDouble(); _rate[k] = 0.05f + 0.1f * (float)_rnd.NextDouble(); }
            _pt = new ComputeBuffer(PtMax, 16); _seed = new ComputeBuffer(PtMax, 4); _seed.SetData(_seeds);
            _mat.SetBuffer("_FaPt", _pt); _mat.SetBuffer("_FaSeed", _seed);
        }

        float R() => (float)_rnd.NextDouble();

        // runtime.js updateParticles; boat (bx, bz) and camera (cx, cz) in the web frame, windKt the sim's wind (12 when unknown)
        public void Update(float time, float dt, float bx, float bz, float cx, float cz, float windKt, Camera cam)
        {
            var box = _p.box != null && _p.box.Length >= 3 ? _p.box : new float[] { 90, 25, 90 }; var yr = _p.y != null && _p.y.Length >= 2 ? _p.y : new float[] { 0.5f, 30 };
            float ox = (bx + cx) * 0.5f, oz = (bz + cz) * 0.5f, bas = Mathf.Max(2, windKt * KT);
            if (!_ready)
            {
                for (int i = 0; i < _count; i++) _data[i] = new Vector4(ox + (R() * 2 - 1) * box[0], yr[0] + R() * (yr[1] - yr[0]), oz + (R() * 2 - 1) * box[2], _data[i].w);
                _ready = true;
            }
            float rise = _p.rise, vis = _p.speedScale;
            float gx0 = ox - box[0], gz0 = oz - box[2], cw = 2 * box[0] / (G - 1), ch = 2 * box[2] / (G - 1);
            for (int j = 0; j < G; j++)
                for (int i = 0; i < G; i++)
                {
                    var f = _field(gx0 + i * cw, gz0 + j * ch); int q = (j * G + i) * 4;
                    _grid[q] = Mathf.Cos(f.Direction) * f.Speed; _grid[q + 1] = Mathf.Sin(f.Direction) * f.Speed; _grid[q + 2] = f.Turbulence; _grid[q + 3] = f.Updraft;
                }
            for (int i = 0; i < _count; i++)
            {
                var d = _data[i]; float x = d.x, y = d.y, z = d.z, life = d.w;
                float u = Mathf.Clamp((x - gx0) / cw, 0, G - 1.001f), v = Mathf.Clamp((z - gz0) / ch, 0, G - 1.001f);
                int iu = (int)u, iv = (int)v; float fu = u - iu, fv = v - iv;
                int a = (iv * G + iu) * 4, b = a + 4, c = a + G * 4, e = c + 4;
                float w0 = (1 - fu) * (1 - fv), w1 = fu * (1 - fv), w2 = (1 - fu) * fv, w3 = fu * fv;
                float wx = _grid[a] * w0 + _grid[b] * w1 + _grid[c] * w2 + _grid[e] * w3, wz = _grid[a + 1] * w0 + _grid[b + 1] * w1 + _grid[c + 1] * w2 + _grid[e + 1] * w3;
                float turb = _grid[a + 2] * w0 + _grid[b + 2] * w1 + _grid[c + 2] * w2 + _grid[e + 2] * w3, upd = _grid[a + 3] * w0 + _grid[b + 3] * w1 + _grid[c + 3] * w2 + _grid[e + 3] * w3;
                float s = bas * vis * (1 + turb * 0.6f * Mathf.Sin(time * 3 + _seeds[i] * 20)), wob = 0.6f + turb * 2.5f;
                x += (wx * s + Mathf.Sin(time * 1.3f + _seeds[i] * 31) * wob) * dt;
                z += (wz * s + Mathf.Cos(time * 1.1f + _seeds[i] * 17) * wob) * dt;
                y += (rise + upd * 0.8f + Mathf.Sin(time * 0.9f + _seeds[i] * 11) * 0.3f) * dt;
                life += _rate[i] * dt;
                bool respawn = life >= 1;
                if (x - ox > box[0]) x -= 2 * box[0]; else if (ox - x > box[0]) x += 2 * box[0];
                if (z - oz > box[2]) z -= 2 * box[2]; else if (oz - z > box[2]) z += 2 * box[2];
                if (y > yr[1] || y < yr[0]) respawn = true;
                if (respawn) { life = 0; x = ox + (R() * 2 - 1) * box[0]; z = oz + (R() * 2 - 1) * box[2]; y = yr[0] + R() * (yr[1] - yr[0]) * (rise > 0 ? 0.3f : 1); }
                _data[i] = new Vector4(x, y, z, life);
            }
            _pt.SetData(_data);
            float h = cam != null ? cam.pixelHeight : 800; float fov = cam != null ? cam.fieldOfView : 50;
            _mat.SetFloat("uPixel", h * 0.5f / Mathf.Tan(fov * Mathf.PI / 360f));
        }

        public void Draw(Vector3 centreUnity, int layer)
        {
            var rp = new RenderParams(_mat) { worldBounds = new Bounds(centreUnity, Vector3.one * 4000f), layer = layer, shadowCastingMode = ShadowCastingMode.Off, receiveShadows = false };
            Graphics.RenderPrimitives(rp, MeshTopology.Triangles, _count * 6);
        }

        public void Dispose() { _pt?.Release(); _seed?.Release(); if (_mat != null) UnityEngine.Object.Destroy(_mat); }
    }

    public sealed class FantasyTrail : IDisposable
    {
        const int N = 220;
        struct Pt { public float x, z, t, s; }
        readonly List<Pt> _pts = new List<Pt>();
        readonly Mesh _mesh; readonly Material _mat; readonly GameObject _go;
        readonly Vector3[] _pos = new Vector3[N * 2]; readonly Vector2[] _uv0 = new Vector2[N * 2], _uv1 = new Vector2[N * 2];
        readonly FantasyTrailMeta _t; float _s;

        public FantasyTrail(Shader shader, FantasyTrailMeta t, Transform parent, int layer)
        {
            _t = t ?? new FantasyTrailMeta();
            int mode = Mathf.Max(0, Array.IndexOf(new[] { "foam", "glow", "rainbow", "gold" }, _t.mode));
            bool add = mode != 0;
            _mat = new Material(shader) { name = "fantasy trail" };
            _mat.SetVector("uColA", FantasyColor.Linear(_t.color)); _mat.SetVector("uColB", FantasyColor.Linear(_t.color2 >= 0 ? _t.color2 : _t.color));
            _mat.SetFloat("uMode", mode); _mat.SetFloat("uBright", _t.brightness); _mat.SetFloat("_Additive", add ? 1 : 0);
            _mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha); _mat.SetFloat("_DstBlend", add ? (float)BlendMode.One : (float)BlendMode.OneMinusSrcAlpha);
            _mesh = new Mesh { name = "fantasy trail", indexFormat = IndexFormat.UInt16 }; _mesh.MarkDynamic();
            var side = new Vector2[N * 2];
            for (int i = 0; i < N; i++) { side[i * 2] = new Vector2(0, -1); side[i * 2 + 1] = new Vector2(0, 1); }
            var idx = new int[(N - 1) * 6];
            for (int i = 0; i < N - 1; i++) { int a = i * 2, k = i * 6; idx[k] = a; idx[k + 1] = a + 2; idx[k + 2] = a + 1; idx[k + 3] = a + 1; idx[k + 4] = a + 2; idx[k + 5] = a + 3; }   // two-sided material: winding is free
            _mesh.vertices = _pos; _mesh.uv = _uv0; _mesh.uv2 = _uv1; _mesh.SetIndices(idx, MeshTopology.Triangles, 0, false);
            _mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 100000f);
            _side = side;
            _go = new GameObject("FantasyTrail") { layer = layer }; _go.transform.SetParent(parent, false);
            _go.AddComponent<MeshFilter>().sharedMesh = _mesh;
            var r = _go.AddComponent<MeshRenderer>(); r.sharedMaterial = _mat; r.shadowCastingMode = ShadowCastingMode.Off; r.receiveShadows = false;
            _go.SetActive(false);
        }
        readonly Vector2[] _side;

        // runtime.js updateTrail; (x, z) the boat (web frame), waterY returns the water height + a hair
        public void Update(float time, float x, float z, Func<float, float, float> waterY)
        {
            float life = _t.life, w0 = _t.width;
            int cnt = _pts.Count; var last = cnt > 0 ? _pts[cnt - 1] : default;
            float step = cnt > 0 ? Mathf.Sqrt((x - last.x) * (x - last.x) + (z - last.z) * (z - last.z)) : 0;
            if (cnt > 0 && step > 60) { _pts.Clear(); cnt = 0; }
            if (cnt == 0 || step > 0.9f) { _s += cnt > 0 ? step : 0; _pts.Add(new Pt { x = x, z = z, t = time, s = _s }); }
            var l2 = _pts[_pts.Count - 1];
            float sNow = _s + Mathf.Sqrt((x - l2.x) * (x - l2.x) + (z - l2.z) * (z - l2.z));
            while (_pts.Count > 0 && (time - _pts[0].t > life || _pts.Count > N)) _pts.RemoveAt(0);
            int n = _pts.Count;
            for (int i = 0; i < n; i++)
            {
                var p = _pts[i]; var a = _pts[Mathf.Max(0, i - 1)]; var b = _pts[Mathf.Min(n - 1, i + 1)];
                float dx = b.x - a.x, dz = b.z - a.z; float l = Mathf.Sqrt(dx * dx + dz * dz); if (l == 0) l = 1; dx /= l; dz /= l;
                float age = Mathf.Clamp01((time - p.t) / life), dist = Mathf.Max(0, sNow - p.s), w = Mathf.Min(w0 * 0.5f + 0.354f * dist, 40f);   // a Kelvin V: arms at ~19.5 degrees
                float y = waterY(p.x, p.z) + 0.04f;
                _pos[i * 2] = new Vector3(p.x - dz * w, y, -(p.z + dx * w)); _pos[i * 2 + 1] = new Vector3(p.x + dz * w, y, -(p.z - dx * w));
                _uv0[i * 2] = new Vector2(age, -1); _uv0[i * 2 + 1] = new Vector2(age, 1);
                _uv1[i * 2] = _uv1[i * 2 + 1] = new Vector2(w, dist);
            }
            _go.SetActive(n > 1);
            if (n > 1)
            {
                _mesh.vertices = _pos; _mesh.uv = _uv0; _mesh.uv2 = _uv1;
                _mesh.SetSubMesh(0, new SubMeshDescriptor(0, (n - 1) * 6), MeshUpdateFlags.DontRecalculateBounds);
            }
        }

        public void SetVisible(bool on) { if (_go != null) _go.SetActive(on); }
        public void Dispose() { if (_go != null) UnityEngine.Object.Destroy(_go); if (_mesh != null) UnityEngine.Object.Destroy(_mesh); if (_mat != null) UnityEngine.Object.Destroy(_mat); }
    }
}
