// FirewatchView.cs — firewatchAtmosphere.js installFirewatch / update, phase 4c-1: owns the Palette (morning on load, as
// palette.js), publishes it as the global uniforms, draws sky.js's dome (FoilLab/FwSky) and, by day, does what fw.update
// re-asserts every frame: hides atmosphere.js's dome and env's sky (so the Firewatch dome is the sky), points the
// light (env.moonDir, which also feeds the water's uMoonDir) along the palette sun, sets its colour and intensity, the
// hemisphere fill (skyMid / bounce x hemiIntensity, x1.35 on phones), ACES at the palette exposure, and bloom strength /
// threshold on the URP Volume. Phones also run the grade on the palette colours (setCpuGrade). The water's Firewatch
// flatten and shore-foam tint are compiled into Water.shader (unity/tools/extract_fw.mjs); uFwWater toggles them.
// EnvironmentView calls ApplyFrame from its LateUpdate. Not yet (4c-2): clouds.js, the fwFog / matte sweep over the
// terrain, trees and boat (flattenTerrain / unifyMaterial), the grade pass and LUT, the vignette, the godrays tint.
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace FoilLab
{
    public sealed class FirewatchView : MonoBehaviour
    {
        [SerializeField] Shader skyShader;
        [Tooltip("Optional: the Volume whose Bloom the palette drives (else the first Volume with a Bloom override).")]
        [SerializeField] Volume volume;
        [Tooltip("app.js ?fw=0: off = the plain atmosphere.js look.")]
        [SerializeField] bool on = true;

        const float MobileHemiBoost = 1.35f;
        public Palette P { get; private set; }
        public bool On => on && isActiveAndEnabled;
        Material _skyMat; MeshRenderer _skyR; Transform _skyT;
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

        void OnDestroy() { P?.Dispose(); if (_skyMat != null) Destroy(_skyMat); }

        /// <summary>Mark the palette changed (Sky / Water pickers): uploaded on the next frame.</summary>
        public void Changed() => _dirty = true;

        /// <summary>The UI's Sky picker (app.js onScene 'sky'): one palette look.</summary>
        public void SetSky(string preset) { P.ApplyPreset(preset); _dirty = true; }
        /// <summary>firewatch / classic water (fw.setWater).</summary>
        public void SetWaterMode(bool firewatch) { P.FwWater = firewatch; _dirty = true; }

        /// <summary>fw.update for this frame. Returns true when the Firewatch dome replaces the other skies.</summary>
        internal bool ApplyFrame(bool day, bool mobile, int noReflectLayer, Camera cam, Material water, Light sun)
        {
            if (!On) { _skyR.enabled = false; return false; }
            if (mobile != _mobile) { _mobile = mobile; P.SetCpuGrade(mobile); _dirty = true; }
            if (_dirty) { P.Upload(); _dirty = false; }
            _skyT.gameObject.layer = noReflectLayer;
            _skyR.enabled = day;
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
