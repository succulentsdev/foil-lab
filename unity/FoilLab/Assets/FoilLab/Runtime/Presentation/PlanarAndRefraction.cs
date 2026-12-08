// PlanarAndRefraction.cs — the water's two scene inputs from env.js, for Water.shader's _FL_REFR / _FL_PLANAR:
//   refraction (env.js refraction pre-pass -> uSceneTex / uSceneDepth): URP's opaque and depth textures, bound in the
//     shader by name; here uBufSize, uCamNF (swapped to (far, near) on reversed-Z platforms: dwLinZ of a raw reversed
//     depth is then exact) and uRefrOn. Needs Opaque Texture (no downsampling) and Depth Texture on the URP asset.
//   planar reflection (pass 4 "RTX on"): a half-res HDR mirror of the scene across y = 0 with mips, drawn before the main
//     camera by a camera at the mirrored eye looking at the mirrored target with the mirrored up (env.js's construction:
//     a real camera, so no winding flip), its near plane made oblique on y = -0.02 so nothing below the surface is
//     mirrored up, cleared to alpha 0 (coverage), everything on the no-reflect layer (water, skies, foam, spray, the
//     under-water meshes) left out. uPlanarMat = bias · projection (before the oblique change, as env.js) · view · F, so
//     the web-frame water positions project into it. Off when the eye is below 0.02 m, as env.js.
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace FoilLab
{
    public sealed class PlanarAndRefraction : System.IDisposable
    {
        public const float ReflNear = 0.5f, ReflFar = 60000f;   // LOOK.reflection.near / far
        readonly Camera _main;
        readonly Material _water;
        readonly int _noReflectLayer;
        readonly bool _planar;
        Camera _refl;
        RenderTexture _rt;
        bool _rendering;

        static readonly Matrix4x4 F = Matrix4x4.Scale(new Vector3(1, 1, -1));
        static readonly Matrix4x4 Bias = Matrix4x4.TRS(new Vector3(0.5f, 0.5f, 0.5f), Quaternion.identity, new Vector3(0.5f, 0.5f, 0.5f));

        public PlanarAndRefraction(Camera main, Material water, bool refraction, bool planar, int noReflectLayer)
        {
            _main = main; _water = water; _planar = planar; _noReflectLayer = noReflectLayer;
            if (refraction) { water.EnableKeyword("_FL_REFR"); water.SetFloat("uRefrOn", 1); }
            else { water.DisableKeyword("_FL_REFR"); water.SetFloat("uRefrOn", 0); }
            if (planar)
            {
                var go = new GameObject("FoilLab Planar Reflection Camera") { hideFlags = HideFlags.HideAndDontSave };
                _refl = go.AddComponent<Camera>();
                _refl.enabled = false;
                _refl.clearFlags = CameraClearFlags.SolidColor;
                _refl.backgroundColor = new Color(0, 0, 0, 0);
                _refl.allowHDR = true; _refl.allowMSAA = false;
                var data = go.AddComponent<UniversalAdditionalCameraData>();
                data.renderShadows = false;                     // env.js: shadow maps are not redrawn for the mirror
                data.requiresColorOption = CameraOverrideOption.Off;
                data.requiresDepthOption = CameraOverrideOption.Off;
                data.renderPostProcessing = false;
                water.EnableKeyword("_FL_PLANAR");
                RenderPipelineManager.beginCameraRendering += OnBeginCamera;
            }
            else { water.DisableKeyword("_FL_PLANAR"); water.SetFloat("uPlanarOn", 0); }
        }

        /// <summary>Per frame, after the camera moved: the refraction inputs.</summary>
        public void Update()
        {
            if (_main == null) return;
            float scale = UniversalRenderPipeline.asset != null ? UniversalRenderPipeline.asset.renderScale : 1f;
            _water.SetVector("uBufSize", new Vector4(_main.pixelWidth * scale, _main.pixelHeight * scale, 0, 0));
            float n = _main.nearClipPlane, f = _main.farClipPlane;
            _water.SetVector("uCamNF", SystemInfo.usesReversedZBuffer ? new Vector4(f, n, 0, 0) : new Vector4(n, f, 0, 0));
        }

        void OnBeginCamera(ScriptableRenderContext ctx, Camera cam)
        {
            if (_rendering || cam != _main || _refl == null) return;
            var eye = cam.transform.position;
            if (eye.y <= 0.02f) { _water.SetFloat("uPlanarOn", 0); return; }

            int w = Mathf.Max(1, cam.pixelWidth / 2), h = Mathf.Max(1, cam.pixelHeight / 2);
            if (_rt == null || _rt.width != w || _rt.height != h)
            {
                if (_rt != null) _rt.Release();
                _rt = new RenderTexture(w, h, 24, RenderTextureFormat.ARGBHalf) { name = "FoilLab Planar", useMipMap = true, autoGenerateMips = true, filterMode = FilterMode.Trilinear, wrapMode = TextureWrapMode.Clamp };
                _rt.Create();
            }
            // env.js: mirror the eye, the look target and the up vector in y = 0 (Unity's frame keeps y)
            var fwd = cam.transform.forward; var up = cam.transform.up;
            var target = eye + fwd;
            var reye = new Vector3(eye.x, -eye.y, eye.z);
            var rtarget = new Vector3(target.x, -target.y, target.z);
            var rup = new Vector3(up.x, -up.y, up.z);
            _refl.transform.SetPositionAndRotation(reye, Quaternion.LookRotation(rtarget - reye, rup));
            _refl.fieldOfView = cam.fieldOfView; _refl.aspect = cam.aspect;
            _refl.nearClipPlane = ReflNear; _refl.farClipPlane = ReflFar;
            _refl.cullingMask = cam.cullingMask & ~(1 << _noReflectLayer);
            _refl.ResetProjectionMatrix();
            var proj = _refl.projectionMatrix;   // GL convention; Unity flips for the target itself, sampling stays consistent
            var view = _refl.worldToCameraMatrix;
            _water.SetMatrix("uPlanarMat", Bias * proj * view * F);   // web-frame water position -> mirror uv

            // oblique near plane = the water plane (y = -0.02, normal up), in the mirror camera's space
            var plane = view.inverse.transpose * new Vector4(0, 1, 0, 0.02f);
            _refl.projectionMatrix = _refl.CalculateObliqueMatrix(plane);
            _refl.targetTexture = _rt;

            _rendering = true;
            try
            {
                var req = new UniversalRenderPipeline.SingleCameraRequest { destination = _rt };
                if (RenderPipeline.SupportsRenderRequest(_refl, req)) RenderPipeline.SubmitRenderRequest(_refl, req);
            }
            finally { _rendering = false; }
            _water.SetTexture("uPlanarTex", _rt);
            _water.SetFloat("uPlanarOn", 1);
        }

        public void Dispose()
        {
            RenderPipelineManager.beginCameraRendering -= OnBeginCamera;
            if (_refl != null) Object.Destroy(_refl.gameObject);
            if (_rt != null) _rt.Release();
        }
    }
}
