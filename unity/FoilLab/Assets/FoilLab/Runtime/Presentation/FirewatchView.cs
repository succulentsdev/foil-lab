// FirewatchView.cs — firewatchAtmosphere.js installFirewatch / update, phase 4c-1: owns the Palette (morning on load, as
// palette.js), publishes it as the global uniforms, draws sky.js's dome (FoilLab/FwSky) and, by day, does what fw.update
// re-asserts every frame: hides atmosphere.js's dome and env's sky (so the Firewatch dome is the sky), points the
// light (env.moonDir, which also feeds the water's uMoonDir) along the palette sun, sets its colour and intensity, the
// hemisphere fill (skyMid / bounce x hemiIntensity, x1.35 on phones), ACES at the palette exposure, and bloom strength /
// threshold on the URP Volume. Phones also run the grade on the palette colours (setCpuGrade). The water's Firewatch
// flatten and shore-foam tint are compiled into Water.shader (unity/tools/extract_fw.mjs); uFwWater toggles them.
// EnvironmentView calls ApplyFrame from its LateUpdate.
// Phase 4c-2: clouds.js's cumulus field (FwClouds, by day); uFwOn, which turns on flattenTerrain / unifyMaterial in
// TerrainGround.shader and Terrain.shader (the boat stays out: app.js passes exclude: boat.group); terrain.setFog
// (fogFar, 1/9000) by day (TerrainDayFog: applied on every day look here, the web does it on the first frame only);
// post.js's grade pass (FwGrade.shader in a Full Screen Pass Renderer Feature, uFwGrade 1) or, on phones, the CSS
// vignette (uFwGrade 2). Phase 4d-1: the godrays take the palette's shaft tint and the clouds' ellipsoids (Godrays.cs
// reads ShaftTint / CloudOccluders). Not ported: the .cube LUT (no look sets one), the grade's shafts / sun halo (off
// on the web unless ?gradesun=1), ShaftsPass (?shafts=1).
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace FoilLab
{
    public sealed class FirewatchView : MonoBehaviour
    {
        [SerializeField] Shader skyShader;
        [Tooltip("FoilLab/FwClouds (found by name if empty)")]
        [SerializeField] Shader cloudShader;
        [Tooltip("Optional: the Volume whose Bloom the palette drives (else the first Volume with a Bloom override).")]
        [SerializeField] Volume volume;
        [Tooltip("app.js ?fw=0: off = the plain atmosphere.js look.")]
        [SerializeField] bool on = true;

        const float MobileHemiBoost = 1.35f;
        public Palette P { get; private set; }
        public bool On => on && isActiveAndEnabled;
        Material _skyMat, _cloudMat; MeshRenderer _skyR; Transform _skyT;
        FwCloudField _clouds;
        bool _cloudsVisible;
        bool _dirty = true, _mobile;

        void Awake()
        {
            P = new Palette();
            _skyMat = new Material(skyShader != null ? skyShader : Shader.Find("FoilLab/FwSky")) { name = "FoilLab Fw Sky (runtime)" };
            var sky = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            sky.name = "FwSkyDome";
            Destroy(sky.GetComponent<Collider>());
            sky.transform.SetParent(transform, false);
            sky.transform.localScale = Vector3.one * 200f;   // any size: the shader puts it on the far plane
            _skyR = sky.GetComponent<MeshRenderer>();
            _skyR.sharedMaterial = _skyMat;
            _skyR.shadowCastingMode = ShadowCastingMode.Off;
            _skyR.receiveShadows = false;
            _skyR.enabled = false;
            _skyT = sky.transform;
        }

        void OnDisable() => ClearGlobals();
        void OnDestroy()
        {
            ClearGlobals();
            _clouds?.Destroy(); _clouds = null;
            P?.Dispose(); if (_skyMat != null) Destroy(_skyMat); if (_cloudMat != null) Destroy(_cloudMat);
        }
        static void ClearGlobals() { Shader.SetGlobalFloat("uFwOn", 0); Shader.SetGlobalFloat("uFwGrade", 0); }

        /// <summary>clouds.js CLOUD_U for the godrays (Godrays.cs): how many, 0 while the clouds are hidden.</summary>
        public int CloudOccluders(Vector4[] centres, Vector4[] radii) =>
            On && _clouds != null ? _clouds.Occluders(Time.timeSinceLevelLoad, _cloudsVisible, centres, radii) : 0;

        /// <summary>fw.update's post.updateGodraysTint: the palette's shaftColor, addGain 0.1 + 0.6 x shaftStrength.</summary>
        public bool ShaftTint(out Color color, out float addGain)
        {
            var c = P != null ? P.Col("shaftColor") : null;
            color = c != null ? new Color((float)c[0], (float)c[1], (float)c[2]) : Color.white;
            addGain = P != null ? 0.1f + 0.6f * (float)P.Num("shaftStrength") : 0.5f;
            return On && c != null;
        }

        /// <summary>fw.update's terrain.setFog(P.c.fogFar, 1 / 9000): the terrain's day fog under the Firewatch layer.</summary>
        public bool TerrainDayFog(out Vector4 color, out float density)
        {
            var c = P != null ? P.Col("fogFar") : null;
            color = c != null ? new Vector4((float)c[0], (float)c[1], (float)c[2], 0) : Vector4.zero;
            density = 1f / 9000f;
            return On && c != null;
        }

        /// <summary>Mark the palette changed (Sky / Water pickers): uploaded on the next frame.</summary>
        public void Changed() => _dirty = true;

        /// <summary>The UI's Sky picker (app.js onScene 'sky'): one palette look.</summary>
        public void SetSky(string preset) { P.ApplyPreset(preset); _dirty = true; }
        /// <summary>firewatch / classic water (fw.setWater).</summary>
        public void SetWaterMode(bool firewatch) { P.FwWater = firewatch; _dirty = true; }

        /// <summary>fw.update for this frame. Returns true when the Firewatch dome replaces the other skies.</summary>
        internal bool ApplyFrame(bool day, bool mobile, int noReflectLayer, Camera cam, Material water, Light sun)
        {
            if (!On) { _skyR.enabled = false; _clouds?.Update(0, false); _cloudsVisible = false; ClearGlobals(); return false; }
            if (mobile != _mobile) { _mobile = mobile; P.SetCpuGrade(mobile); _dirty = true; }
            if (_dirty) { P.Upload(); _dirty = false; }
            _skyT.gameObject.layer = noReflectLayer;
            _skyR.enabled = day;
            Shader.SetGlobalFloat("uFwOn", 1);   // flattenTerrain / unifyMaterial (patched at install: day and night)
            // the grade pass stays in the composer by night; phones: the CSS vignette, by day only
            Shader.SetGlobalFloat("uFwGrade", mobile ? 2 : 1);
            Shader.SetGlobalFloat("uFwTime", Time.time);
            Shader.SetGlobalFloat("uFwCssVignette", day ? Mathf.Min(1f, (float)P.Num("vignette") * 1.6f) : 0f);
            if (_clouds == null || _clouds.Lite != mobile)   // makeClouds({ lite: mobile })
            {
                _clouds?.Destroy();
                if (_cloudMat == null) _cloudMat = new Material(cloudShader != null ? cloudShader : Shader.Find("FoilLab/FwClouds")) { name = "FoilLab Fw Clouds (runtime)" };
                _clouds = new FwCloudField(transform, _cloudMat, mobile, noReflectLayer);
            }
            _clouds.Update(Time.timeSinceLevelLoad, day);   // clouds.update(performance.now() * 0.001, day)
            _cloudsVisible = day;
            if (!day) return false;
            if (cam != null) _skyT.position = cam.transform.position;
            var sd = P.SunDir;
            if (water != null) water.SetVector("uMoonDir", new Vector4((float)sd[0], (float)sd[1], (float)sd[2], 0));   // env.moonDir.copy(P.sunDir)
            if (sun != null) { sun.color = P.UnityColor("sunColor"); sun.intensity = (float)P.Num("sunIntensity") / Mathf.PI; }   // URP Lambert has no 1/pi
            float hi = (float)P.Num("hemiIntensity") * (mobile ? MobileHemiBoost : 1f);
            var hs = P.Col("skyMid"); var hg = P.Col("bounce");
            Shader.SetGlobalVector("_FlHemiSky", new Vector4((float)hs[0] * hi, (float)hs[1] * hi, (float)hs[2] * hi, 0));
            Shader.SetGlobalVector("_FlHemiGround", new Vector4((float)hg[0] * hi, (float)hg[1] * hi, (float)hg[2] * hi, 0));
            Shader.SetGlobalFloat("FL_ToneMapKind", 1);   // renderer.toneMapping = ACESFilmic
            Shader.SetGlobalFloat("toneMappingExposure", (float)P.Num("exposure"));
            var b = FindBloom();
            if (b != null) { b.intensity.Override((float)P.Num("bloomStrength")); b.threshold.Override((float)P.Num("bloomThreshold")); }
            return true;
        }

        Bloom FindBloom()
        {
            if (volume == null)
                foreach (var vo in FindObjectsByType<Volume>(FindObjectsSortMode.None))
                    if (vo.profile != null && vo.profile.Has<Bloom>()) { volume = vo; break; }
            return volume != null && volume.profile != null && volume.profile.TryGet(out Bloom bl) ? bl : null;
        }
    }
}
