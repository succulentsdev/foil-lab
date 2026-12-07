// EnvironmentView.cs — the lake surface and sky dome of env.js in the Unity scene.
//  - builds the web build's water grid (383² high / 181² low, 0.25 m cells near the camera growing to 20 km) and the
//    100 m sky dome that follows the camera
//  - starts both materials from the web build's own uniform values (EnvLookData, generated from env.js) for night or day
//  - every frame feeds them from the simulation through WaterUniformDriver (waves, wind, contacts, camera, boat)
//  - points the scene's main directional light along env's moon / sun direction, so URP lighting and the water's
//    sun shadow agree with the shaders
// The shaders run in the web build's right-handed frame; positions cross over through SimToUnity / FL_ToWeb.
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public enum WaterQuality { High, Low, Lite }

    [DefaultExecutionOrder(100)]   // after SimRunner (-100) and the boat view
    public sealed class EnvironmentView : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] Camera viewCamera;
        [Tooltip("The scene's directional light: aimed along env's moon (night) or sun (day) direction every frame")]
        [SerializeField] Light mainLight;
        [SerializeField] bool day = true;
        [SerializeField] WaterQuality quality = WaterQuality.High;
        [Tooltip("Water extent from the camera, m (env.js waterExtent)")]
        [SerializeField] float waterExtent = 20000f;
        [SerializeField] Shader waterShader, skyShader;

        Material _water, _sky;
        Transform _skyT;
        WaterUniformDriver _driver;
        bool _appliedDay;
        readonly Vector4[] _waveA = new Vector4[WaterUniformDriver.NW], _waveB = new Vector4[WaterUniformDriver.NW];
        readonly Vector4[] _microA = new Vector4[WaterUniformDriver.NM], _microB = new Vector4[WaterUniformDriver.NM];
        readonly Vector4[] _contacts = new Vector4[WaterUniformDriver.NC];

        public bool Day { get => day; set { day = value; ApplyLook(); } }
        public Material WaterMaterial => _water;
        public Material SkyMaterial => _sky;

        void Awake()
        {
            if (viewCamera == null) viewCamera = Camera.main;
            if (mainLight == null) mainLight = RenderSettings.sun;
            var ws = waterShader != null ? waterShader : Shader.Find("FoilLab/Water");
            var ss = skyShader != null ? skyShader : Shader.Find("FoilLab/Sky");
            _water = new Material(ws) { name = "FoilLab Water (runtime)" };
            if (quality == WaterQuality.Lite) _water.EnableKeyword("_FL_WATER_LITE");
            _sky = new Material(ss) { name = "FoilLab Sky (runtime)" };
            _driver = new WaterUniformDriver(quality != WaterQuality.High);

            var water = new GameObject("Water");
            water.transform.SetParent(transform, false);
            water.AddComponent<MeshFilter>().sharedMesh = BuildWaterGrid(quality != WaterQuality.High, waterExtent);
            var wr = water.AddComponent<MeshRenderer>();
            wr.sharedMaterial = _water;
            wr.shadowCastingMode = ShadowCastingMode.Off;   // look 27: the water never casts
            wr.receiveShadows = true;

            var sky = GameObject.CreatePrimitive(PrimitiveType.Sphere);   // unit sphere: radius 0.5
            sky.name = "SkyDome";
            Destroy(sky.GetComponent<Collider>());
            sky.transform.SetParent(transform, false);
            sky.transform.localScale = Vector3.one * 200f;                // env.js: SphereGeometry(100)
            var sr = sky.GetComponent<MeshRenderer>();
            sr.sharedMaterial = _sky;
            sr.shadowCastingMode = ShadowCastingMode.Off;
            sr.receiveShadows = false;
            _skyT = sky.transform;

            if (viewCamera != null && viewCamera.farClipPlane < 6000f) viewCamera.farClipPlane = 6000f;   // env uCamNF
            ApplyLook();
        }

        /// <summary>The web build's water grid: positions (x, 0, z) and the local grid spacing in uv.x (env.js aSpacing).</summary>
        public static Mesh BuildWaterGrid(bool low, float extent)
        {
            WaterUniformDriver.GridAxis(low, extent, out var coord, out var spacing);
            int n = coord.Length;
            var pos = new Vector3[n * n];
            var uv = new Vector2[n * n];
            for (int j = 0; j < n; j++)
                for (int i = 0; i < n; i++)
                {
                    int k = j * n + i;
                    pos[k] = SimToUnity.Point(coord[i], 0, coord[j]);
                    uv[k] = new Vector2((float)System.Math.Max(spacing[i], spacing[j]), 0);
                }
            var idx = new int[(n - 1) * (n - 1) * 6];
            int q = 0;
            for (int j = 0; j < n - 1; j++)
                for (int i = 0; i < n - 1; i++)
                {
                    int a = j * n + i, b = (j + 1) * n + i, c = j * n + i + 1, d = (j + 1) * n + i + 1;
                    idx[q++] = a; idx[q++] = b; idx[q++] = c;   // CCW from +y in the web frame (env.js) ...
                    idx[q++] = b; idx[q++] = d; idx[q++] = c;
                }
            SimToUnity.FlipWinding(idx);                         // ... reversed for Unity (the pass draws both faces anyway)
            var m = new Mesh { name = low ? "FoilLab Water Grid (low)" : "FoilLab Water Grid", indexFormat = IndexFormat.UInt32 };
            m.vertices = pos;
            m.uv = uv;
            m.triangles = idx;
            m.bounds = new Bounds(Vector3.zero, Vector3.one * (extent * 3f));   // the vertex shader moves it with the camera: never cull
            return m;
        }

        static void Apply(Material m, EnvLookData.E[] entries)
        {
            foreach (var e in entries)
            {
                var v = e.V;
                switch (e.Kind)
                {
                    case EnvLookData.K.Float: m.SetFloat(e.Name, v[0]); break;
                    case EnvLookData.K.Vector: m.SetVector(e.Name, new Vector4(v[0], v[1], v[2], v[3])); break;
                    case EnvLookData.K.VectorArray:
                        {
                            var arr = new Vector4[v.Length / 4];
                            for (int i = 0; i < arr.Length; i++) arr[i] = new Vector4(v[i * 4], v[i * 4 + 1], v[i * 4 + 2], v[i * 4 + 3]);
                            m.SetVectorArray(e.Name, arr);
                            break;
                        }
                    case EnvLookData.K.Matrix:
                        {
                            var mm = new Matrix4x4();
                            for (int c = 0; c < 4; c++) for (int r = 0; r < 4; r++) mm[r, c] = v[c * 4 + r];   // three: column-major
                            m.SetMatrix(e.Name, mm);
                            break;
                        }
                }
            }
        }

        void ApplyLook()
        {
            if (_water == null) return;
            Apply(_water, day ? EnvLookData.WaterDay : EnvLookData.WaterNight);
            Apply(_sky, day ? EnvLookData.SkyDay : EnvLookData.SkyNight);
            _appliedDay = day;
        }

        void LateUpdate()
        {
            if (runner == null || runner.Sim == null || viewCamera == null) return;
            if (_appliedDay != day) ApplyLook();
            var camWeb = SimToUnity.ToSim(viewCamera.transform.position);
            _driver.Update(runner.Sim, runner.Waves, camWeb);
            var d = _driver;
            for (int i = 0; i < WaterUniformDriver.NW; i++)
            {
                _waveA[i] = new Vector4(d.WaveA[i * 4], d.WaveA[i * 4 + 1], d.WaveA[i * 4 + 2], d.WaveA[i * 4 + 3]);
                _waveB[i] = new Vector4(d.WaveB[i * 4], d.WaveB[i * 4 + 1], d.WaveB[i * 4 + 2], d.WaveB[i * 4 + 3]);
            }
            for (int i = 0; i < WaterUniformDriver.NM; i++)
            {
                _microA[i] = new Vector4(d.MicroA[i * 4], d.MicroA[i * 4 + 1], d.MicroA[i * 4 + 2], d.MicroA[i * 4 + 3]);
                _microB[i] = new Vector4(d.MicroB[i * 4], d.MicroB[i * 4 + 1], d.MicroB[i * 4 + 2], d.MicroB[i * 4 + 3]);
            }
            for (int i = 0; i < WaterUniformDriver.NC; i++)
                _contacts[i] = new Vector4(d.Contacts[i * 4], d.Contacts[i * 4 + 1], d.Contacts[i * 4 + 2], d.Contacts[i * 4 + 3]);

            var w = _water;
            w.SetFloat("uTime", (float)d.Time);
            w.SetVectorArray("uWaveA", _waveA); w.SetVectorArray("uWaveB", _waveB);
            w.SetVectorArray("uMicroA", _microA); w.SetVectorArray("uMicroB", _microB);
            w.SetVectorArray("uContacts", _contacts);
            w.SetFloat("uWindSpeed", (float)d.WindKt); w.SetFloat("uRippleTime", (float)d.RippleTime);
            w.SetVector("uWindDir", new Vector4((float)d.WindDirX, (float)d.WindDirZ, 0, 0));
            w.SetFloat("uCrest", (float)d.Crest); w.SetFloat("uBaseVar", (float)d.BaseVar);
            w.SetFloat("uNoiseAmp", (float)d.NoiseAmp); w.SetFloat("uNoiseVar", (float)d.NoiseVar);
            w.SetVector("uDetailAmp", new Vector4((float)d.DetailAmpX, (float)d.DetailAmpY, 0, 0));
            w.SetFloat("uWhitecap", (float)d.Whitecap);
            w.SetFloat("uCamUnder", d.CamUnder ? 1 : 0);
            w.SetVector("uGridOffset", new Vector4((float)d.GridOffX, (float)d.GridOffZ, 0, 0));
            w.SetVector("uBoatPos", new Vector4((float)d.BoatPosX, (float)d.BoatPosZ, 0, 0));
            w.SetVector("uBoatFwd", new Vector4((float)d.BoatFwdX, (float)d.BoatFwdZ, 0, 0));
            // the sun's shadow on the near water: by day, on 'high', when the light casts (URP's map stands in for three's)
            bool shadows = day && quality == WaterQuality.High && mainLight != null && mainLight.shadows != LightShadows.None;
            w.SetVector("uSunShadowP", new Vector4(shadows ? 1 : 0, 0, 0, 0));

            _sky.SetFloat("uUnder", d.CamUnder ? 1 : 0);
            _sky.SetFloat("uTime", (float)d.Time);
            _skyT.position = viewCamera.transform.position;

            // the light comes from env's moon / sun direction (web frame)
            if (mainLight != null)
            {
                var md = _water.GetVector("uMoonDir");
                var dir = SimToUnity.Direction(new V3(md.x, md.y, md.z)).normalized;
                if (dir.sqrMagnitude > 1e-6f) mainLight.transform.rotation = Quaternion.LookRotation(-dir, Vector3.up);
            }
        }

        void OnDestroy()
        {
            if (_water != null) Destroy(_water);
            if (_sky != null) Destroy(_sky);
        }
    }
}
