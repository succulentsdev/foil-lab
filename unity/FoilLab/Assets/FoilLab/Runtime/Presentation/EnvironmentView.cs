// EnvironmentView.cs — the lake surface and sky dome of env.js in the Unity scene.
//  - builds the web build's water grid (383² high / 181² low, 0.25 m cells near the camera growing to 20 km) and the
//    100 m sky dome that follows the camera
//  - starts both materials from the web build's own uniform values (EnvLookData, generated from env.js) for night or day
//  - every frame feeds them from the simulation through WaterUniformDriver (waves, wind, contacts, camera, boat)
//  - binds terrain.js's baked shore field (CdA) and env.js's far field to the water: shoreline swash, the beach
//    shallows, the teal -> navy depth fall-off (assign Data/Baked/shore-field.png.bytes and shore-sdf.bin.bytes)
//  - runs wakefield.js's GPU wake field (WakeFieldView) where half-float targets exist, as the web build does: the
//    water then takes the wake's height, slope and foam, and the shader contacts give way to the field's sources
//  - points the scene's main directional light along env's moon / sun direction, so URP lighting and the water's
//    sun shadow agree with the shaders
//  - by day shows atmosphere.js's sky (three's Preetham Sky patched with clouds and the stylised gradient) on its own dome,
//    and its environment-bake variant as RenderSettings.skybox, so Unity's environment reflection (unity_SpecCube0, what
//    the water samples) holds the sky the web build bakes into its PMREM; sets the sun / fog from atmosphere's rig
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
        [Tooltip("firewatchAtmosphere.js: the palette sky, light and water flatten by day (optional; off = atmosphere.js only).")]
        [SerializeField] FirewatchView firewatch;
        [Tooltip("Water extent from the camera, m (env.js waterExtent)")]
        [SerializeField] float waterExtent = 20000f;
        [SerializeField] Shader waterShader, skyShader, atmosphereShader, wakeShader, foamTrailShader, fineSprayShader;
        [Tooltip("Data/Baked/shore-field.png.bytes (terrain.js bake, CdA)")] [SerializeField] TextAsset shoreFieldPng;
        [Tooltip("Data/Baked/shore-sdf.bin.bytes")] [SerializeField] TextAsset shoreSdf;
        [Tooltip("Data/Baked/terrain-ground.bytes (unity/tools/bake_terrain.mjs)")] [SerializeField] TextAsset terrainGround;
        [SerializeField] Shader terrainShader;
        [Tooltip("Data/Baked/cda-near-albedo.jpg.bytes and cda-mid-albedo.jpg.bytes (terrain.js loadBakedOrtho)")]
        [SerializeField] TextAsset orthoNear, orthoMid;
        [Tooltip("Other lakes' ground bakes (same list as Terrain View); FoilLabLaunch.Lake picks. They have no shore field or ortho.")]
        [SerializeField] LakeAssets[] lakes;
        [Tooltip("env.js refraction / depth water (URP asset: Opaque Texture, no downsampling, and Depth Texture on)")]
        [SerializeField] bool refraction = true;
        [Tooltip("env.js pass 4: the half-res planar mirror")] [SerializeField] bool planarReflection = true;
        [Tooltip("Layer left out of the mirror: water, skies, foam, spray, under-water meshes (4 = Unity's built-in 'Water')")]
        [SerializeField] int noReflectLayer = 4;
        PlanarAndRefraction _optics;
        public int NoReflectLayer => noReflectLayer;

        Material _water, _sky, _atm, _atmBake;
        Transform _skyT, _atmT;
        Renderer _skyR, _atmR;
        float _t0;
        WaterUniformDriver _driver;
        WakeFieldView _wake;
        FoamSprayView _fx;
        ShoreField _shore;
        Texture2D _shoreTex, _shoreFarTex;
        TerrainGroundView _ground;
        public ShoreField Shore => _shore;
        bool _appliedDay;
        readonly Vector4[] _waveA = new Vector4[WaterUniformDriver.NW], _waveB = new Vector4[WaterUniformDriver.NW];
        readonly Vector4[] _microA = new Vector4[WaterUniformDriver.NM], _microB = new Vector4[WaterUniformDriver.NM];
        readonly Vector4[] _contacts = new Vector4[WaterUniformDriver.NC];

        public bool Day { get => day; set { day = value; ApplyLook(); } }
        /// <summary>post.js's godrays control (the graphics panel's God rays slider sets Density).</summary>
        public Godrays Godrays { get; } = new Godrays();
        /// <summary>The Firewatch layer, if any (terrain fog, the matte sweep).</summary>
        public FirewatchView Firewatch => firewatch;
        public Material WaterMaterial => _water;
        public Material SkyMaterial => _sky;

        void Awake()
        {
            if (viewCamera == null) viewCamera = Camera.main;
            if (FoilLabLaunch.Gfx != null) quality = FoilLabLaunch.Gfx == "mobile" ? WaterQuality.Lite : WaterQuality.High;   // menu.js: graphics is baked in at start
            if (mainLight == null) mainLight = RenderSettings.sun;
            var ws = waterShader != null ? waterShader : Shader.Find("FoilLab/Water");
            var ss = skyShader != null ? skyShader : Shader.Find("FoilLab/Sky");
            _water = new Material(ws) { name = "FoilLab Water (runtime)" };
            if (quality == WaterQuality.Lite) _water.EnableKeyword("_FL_WATER_LITE");
            _sky = new Material(ss) { name = "FoilLab Sky (runtime)" };
            _driver = new WaterUniformDriver(quality != WaterQuality.High);
            // wakefield.js 'small': a short screen side under 700 px or at most 4 cores
            bool smallDevice = Mathf.Min(Screen.width, Screen.height) < 700 || SystemInfo.processorCount <= 4;
            _wake = new WakeFieldView(smallDevice, wakeShader != null ? wakeShader : Shader.Find("Hidden/FoilLab/WakeSim"));
            _driver.WakeOn = _wake.Supported;
            _driver.WakeW = _wake.Stepper.W;
            if (_wake.Supported) _water.EnableKeyword("_FL_WAKE");
            // wake.js foam trails and fine foil spray (fed by the driver, drawn here)
            _fx = new FoamSprayView(transform, smallDevice,
                foamTrailShader != null ? foamTrailShader : Shader.Find("FoilLab/FoamTrails"),
                fineSprayShader != null ? fineSprayShader : Shader.Find("FoilLab/FineSpray"), 0x2F6E2B1);
            _driver.Foam = _fx.Trails;
            _driver.Spray = _fx.Spray;
            foreach (Transform ch in transform) if (ch.name == "FoamTrails" || ch.name == "FineSpray") ch.gameObject.layer = noReflectLayer;
            var lk = LakeAssets.Find(lakes, FoilLabLaunch.Lake);
            if (lk != null) { shoreFieldPng = null; shoreSdf = null; orthoNear = null; orthoMid = null; if (lk.ground != null) terrainGround = lk.ground; }
            if (shoreFieldPng != null && shoreSdf != null)
            {
                _shore = new ShoreField(DecodeShorePng(shoreFieldPng.bytes), ShoreField.ReadSdf(shoreSdf.bytes));
                _shoreTex = MakeData(ShoreField.Res, TextureFormat.RGBA32, _shore.Rgba, "FoilLab Shore Field");
                _shoreFarTex = MakeData(_shore.FarRes, TextureFormat.R8, _shore.Far, "FoilLab Shore Far Field");
            }
            if (terrainGround != null)
            {
                _ground = new TerrainGroundView(transform, terrainGround.bytes, terrainShader != null ? terrainShader : Shader.Find("FoilLab/TerrainGround"));
                // terrain.js's far ring reaches 28 km (40 km geo x 0.7); the web draws it in a second, far camera pass
                if (viewCamera != null && viewCamera.farClipPlane < 42000f) viewCamera.farClipPlane = 42000f;
                _ground.SetOrtho(orthoNear != null ? orthoNear.bytes : null, orthoMid != null ? orthoMid.bytes : null);
            }
            var at = atmosphereShader != null ? atmosphereShader : Shader.Find("FoilLab/Atmosphere");
            _atm = new Material(at) { name = "FoilLab Atmosphere Sky (runtime)" };
            _atmBake = new Material(at) { name = "FoilLab Atmosphere Bake (runtime skybox)" };
            _atmBake.EnableKeyword("_FL_ATM_BAKE");
            if (quality != WaterQuality.High) { _atm.EnableKeyword("_FL_ATM_LOW"); _atmBake.EnableKeyword("_FL_ATM_LOW"); }   // atmosphere.js 'low'
            Apply(_atm, EnvLookData.AtmSky);
            Apply(_atmBake, EnvLookData.AtmBake);
            _atm.SetFloat("FL_ToneMapKind", EnvLookData.AtmToneMapAgX ? 2 : 1);   // three tone-maps the visible dome ...
            _atm.SetFloat("toneMappingExposure", EnvLookData.AtmExposure);
            _atmBake.SetFloat("FL_ToneMapKind", 0);                                // ... and bakes raw radiance
            _t0 = Time.time;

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
            _skyT = sky.transform; _skyR = sr;

            var atm = GameObject.CreatePrimitive(PrimitiveType.Sphere);   // atmosphere.js dome (any size: the shader works
            atm.name = "AtmosphereDome";                                  // from the view direction, at the far plane)
            Destroy(atm.GetComponent<Collider>());
            atm.transform.SetParent(transform, false);
            atm.transform.localScale = Vector3.one * 200f;
            _atmR = atm.GetComponent<MeshRenderer>();
            _atmR.sharedMaterial = _atm;
            _atmR.shadowCastingMode = ShadowCastingMode.Off;
            _atmR.receiveShadows = false;
            _atmT = atm.transform;

            water.layer = sky.layer = atm.layer = noReflectLayer;   // env.js PLANAR_HIDE
            if (viewCamera != null && viewCamera.farClipPlane < 6000f) viewCamera.farClipPlane = 6000f;   // env uCamNF
            ApplyLook();
            if (viewCamera != null) _optics = new PlanarAndRefraction(viewCamera, _water, refraction, planarReflection, noReflectLayer);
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
            // by day the web build runs with atmosphere.js (env.setAtmosphere): WaterDayAtm, not env's own day look
            Apply(_water, day ? EnvLookData.WaterDayAtm : EnvLookData.WaterNight);
            Apply(_sky, day ? EnvLookData.SkyDay : EnvLookData.SkyNight);
            Apply(_fx.TrailMaterial, day ? EnvLookData.FoamDayAtm : EnvLookData.FoamNight);
            Apply(_fx.SprayMaterial, day ? EnvLookData.SprayDayAtm : EnvLookData.SprayNight);
            BindShore();
            _ground?.ApplyLook(day, _shoreTex, quality != WaterQuality.High, firewatch);   // terrain.js 'low' = GROUND_LITE
            // three tone-maps lit materials per material: AgX at the day exposure, ACES at night (LOOK)
            Shader.SetGlobalFloat("FL_ToneMapKind", day ? (EnvLookData.AtmToneMapAgX ? 2 : 1) : 1);
            Shader.SetGlobalFloat("toneMappingExposure", day ? EnvLookData.AtmExposure : 1f);
            // env.js HemisphereLight fill for the lit materials (BoatLit): atmosphere.js's rig by day, LOOKS.night at night
            if (day)
            {
                float hi = EnvLookData.AtmHemiIntensity; var hs = EnvLookData.AtmHemiSky; var hg = EnvLookData.AtmHemiGround;
                Shader.SetGlobalVector("_FlHemiSky", new Vector4(hs[0] * hi, hs[1] * hi, hs[2] * hi, 0));
                Shader.SetGlobalVector("_FlHemiGround", new Vector4(hg[0] * hi, hg[1] * hi, hg[2] * hi, 0));
            }
            else
            {
                const float hi = 0.5f;   // env.js LOOKS.night: hemiSky #232a5c, hemiGround #05070e, hemiI 0.5 (sRGB hex -> linear)
                var hs = new Color32(0x23, 0x2a, 0x5c, 255); var hg = new Color32(0x05, 0x07, 0x0e, 255);
                Color ls = ((Color)hs).linear, lg = ((Color)hg).linear;
                Shader.SetGlobalVector("_FlHemiSky", new Vector4(ls.r * hi, ls.g * hi, ls.b * hi, 0));
                Shader.SetGlobalVector("_FlHemiGround", new Vector4(lg.r * hi, lg.g * hi, lg.b * hi, 0));
            }
            _appliedDay = day;
            if (day)
            {
                RenderSettings.skybox = _atmBake;                      // three: pmrem.fromScene(bakeScene) -> scene.environment
                RenderSettings.ambientMode = AmbientMode.Skybox;
                RenderSettings.defaultReflectionMode = DefaultReflectionMode.Skybox;
                RenderSettings.fog = true;                             // FogExp2: same law as URP's ExponentialSquared
                RenderSettings.fogMode = FogMode.ExponentialSquared;
                var fc = EnvLookData.AtmFogColor;
                RenderSettings.fogColor = new Color(fc[0], fc[1], fc[2]).gamma;   // Unity colours are sRGB-authored
                RenderSettings.fogDensity = EnvLookData.AtmFogDensity;
                if (mainLight != null)
                {
                    var sc = EnvLookData.AtmSunColor;
                    mainLight.color = new Color(sc[0], sc[1], sc[2]).gamma;
                    mainLight.intensity = EnvLookData.AtmSunIntensity / Mathf.PI;   // three's BRDF_Lambert has the 1/pi, URP's doesn't
                }
                DynamicGI.UpdateEnvironment();                          // re-render the skybox into the environment probe
            }
            else
            {
                RenderSettings.fog = false;
                if (RenderSettings.skybox == _atmBake) RenderSettings.skybox = null;
            }
        }

        // env.js setShoreField / updateShore (terrain shift 0: the field stays in the CdA frame)
        void BindShore()
        {
            if (_shore == null) { _water.SetFloat("uShoreOn", 0); _water.SetFloat("uShoreFarOn", 0); return; }
            _water.SetTexture("uShore", _shoreTex);
            _water.SetVector("uShoreXf", new Vector4((float)ShoreField.CentreX, (float)ShoreField.CentreZ, (float)ShoreField.Size, 255));
            _water.SetFloat("uShoreOn", 1);
            _water.SetTexture("uShoreFar", _shoreFarTex);
            _water.SetFloat("uShoreFarOn", (float)(255 * ShoreField.FarScale));
        }

        /// <summary>The PNG's bytes in the web's row order (row j along +z = the file's j-th row from the top). Exact:
        /// Unity decodes without premultiplying, unlike the web build's canvas (see ShoreField).</summary>
        public static byte[] DecodeShorePng(byte[] png)
        {
            var t = new Texture2D(2, 2, TextureFormat.RGBA32, false, true);
            if (!ImageConversion.LoadImage(t, png, false)) { DestroyImmediateSafe(t); throw new System.ArgumentException("shore field PNG did not decode"); }
            int w = t.width, h = t.height;
            var px = t.GetPixels32();   // row 0 = the image's bottom row
            DestroyImmediateSafe(t);
            var o = new byte[w * h * 4];
            for (int j = 0; j < h; j++)
            {
                int src = (h - 1 - j) * w;
                for (int i = 0; i < w; i++)
                {
                    var c = px[src + i];
                    int k = (j * w + i) * 4;
                    o[k] = c.r; o[k + 1] = c.g; o[k + 2] = c.b; o[k + 3] = c.a;
                }
            }
            return o;
        }

        static void DestroyImmediateSafe(Object o) { if (Application.isPlaying) Object.Destroy(o); else Object.DestroyImmediate(o); }

        // row-major data with row 0 at v = 0, as three's DataTexture with flipY = false
        static Texture2D MakeData(int n, TextureFormat fmt, byte[] data, string name)
        {
            var t = new Texture2D(n, n, fmt, false, true) { name = name, filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            t.LoadRawTextureData(data);
            t.Apply(false, true);
            return t;
        }

        void LateUpdate()
        {
            if (runner == null || runner.Sim == null || viewCamera == null) return;
            if (_appliedDay != day) ApplyLook();
            var camWeb = SimToUnity.ToSim(viewCamera.transform.position);
            _optics?.Update();
            _driver.Update(runner.Sim, runner.Waves, camWeb);
            var d = _driver;
            if (d.Reset) _wake.Clear();
            _wake.Step(d);
            _wake.Publish(_water);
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
            _fx.Push(d, _waveA, _waveB, viewCamera);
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

            // env.applyAtmMode: atmosphere's dome by day above water, env's own sky otherwise
            // with the Firewatch layer on (the web's default), fw.update hides both by day and its own dome is the sky
            bool fwSky = firewatch != null && firewatch.ApplyFrame(day, quality != WaterQuality.High, noReflectLayer, viewCamera, _water, mainLight);
            bool atmOn = day && !d.CamUnder && !fwSky;
            _atmR.enabled = atmOn; _skyR.enabled = !atmOn && !fwSky;
            if (atmOn)
            {
                // atmosphere.update: the cloud layer scrolls with the camera's xz and drifts with the upper wind (web frame)
                float t = Time.time - _t0;
                var dr = EnvLookData.AtmCloudDrift;
                var off = new Vector4((float)camWeb.x + dr[0] * t, (float)camWeb.z + dr[1] * t, 0, 0);
                _atm.SetVector("uCloudOffset", off);
                _atmBake.SetVector("uCloudOffset", off);   // shared uniforms in the web build (the bake itself is not redone per frame)
                _atmT.position = viewCamera.transform.position;
            }

            // the light comes from env's moon / sun direction (web frame)
            if (mainLight != null)
            {
                var md = _water.GetVector("uMoonDir");
                var dir = SimToUnity.Direction(new V3(md.x, md.y, md.z)).normalized;
                if (dir.sqrMagnitude > 1e-6f) mainLight.transform.rotation = Quaternion.LookRotation(-dir, Vector3.up);
                _ground?.SetSun(new Vector3(md.x, md.y, md.z).normalized);   // app.js points TREE_LIGHT.uTreeSun at the sun
                // app.js: the godrays raymarch the wide shadow cascade toward env.moonDir (FoilLabGodraysFeature draws them)
                Godrays.Frame(day, quality != WaterQuality.High, viewCamera, mainLight, new Vector3(md.x, md.y, md.z), d.BoatPosX, d.BoatPosZ, firewatch, Time.deltaTime);
            }
            else FoilLab.Godrays.Stop();
        }

        void OnDestroy()
        {
            FoilLab.Godrays.Stop();
            _wake?.Dispose();
            _fx?.Dispose();
            _ground?.Dispose();
            _optics?.Dispose();
            if (_shoreTex != null) Destroy(_shoreTex);
            if (_shoreFarTex != null) Destroy(_shoreFarTex);
            if (_water != null) Destroy(_water);
            if (_sky != null) Destroy(_sky);
            if (RenderSettings.skybox == _atmBake) RenderSettings.skybox = null;
            if (_atm != null) Destroy(_atm);
            if (_atmBake != null) Destroy(_atmBake);
        }
    }
}
