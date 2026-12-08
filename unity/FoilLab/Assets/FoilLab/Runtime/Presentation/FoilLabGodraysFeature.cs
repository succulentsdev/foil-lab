// FoilLabGodraysFeature.cs — the renderer feature that draws godrays.js's GodraysPass (Hidden/FoilLab/Godrays) for the
// view camera, before URP's post-processing (the web: scene draw -> godrays -> bloom -> grade -> output): the 1/4-res
// raymarch into a half-float target, the bilateral blur into a second, then the depth-aware upsample over a copy of the
// camera colour, which becomes the camera colour. Godrays.cs decides each frame whether it runs and fills the
// shader's globals; this only schedules the three blits. Add it to the PC renderer asset (WIRING.md).
using UnityEngine;
using UnityEngine.Experimental.Rendering;
using UnityEngine.Rendering;
using UnityEngine.Rendering.RenderGraphModule;
using UnityEngine.Rendering.Universal;

namespace FoilLab
{
    public sealed class FoilLabGodraysFeature : ScriptableRendererFeature
    {
        [Tooltip("Hidden/FoilLab/Godrays (found by name if empty)")]
        [SerializeField] Shader shader;
        Material _mat;
        GodraysRenderPass _pass;

        public override void Create()
        {
            if (shader == null) shader = Shader.Find("Hidden/FoilLab/Godrays");
            if (shader == null) return;
            _mat = CoreUtils.CreateEngineMaterial(shader);
            _pass = new GodraysRenderPass(_mat) { renderPassEvent = RenderPassEvent.BeforeRenderingPostProcessing };
        }

        public override void AddRenderPasses(ScriptableRenderer renderer, ref RenderingData renderingData)
        {
            if (_pass == null || !Godrays.Active || renderingData.cameraData.camera != Godrays.ViewCamera) return;
            _pass.ConfigureInput(ScriptableRenderPassInput.Depth);
            renderer.EnqueuePass(_pass);
        }

        protected override void Dispose(bool disposing) => CoreUtils.Destroy(_mat);

        sealed class GodraysRenderPass : ScriptableRenderPass
        {
            readonly Material _m;
            static readonly int LowRes = Shader.PropertyToID("_GrLowRes"), GrTex = Shader.PropertyToID("_GrTex");

            sealed class PassData
            {
                public Material m; public int pass; public TextureHandle src, aux; public Vector4 lowRes;
            }

            public GodraysRenderPass(Material m) { _m = m; }

            public override void RecordRenderGraph(RenderGraph rg, ContextContainer frameData)
            {
                var res = frameData.Get<UniversalResourceData>();
                var cam = frameData.Get<UniversalCameraData>();
                if (res.isActiveTargetBackBuffer || !res.cameraDepthTexture.IsValid()) return;

                var full = cam.cameraTargetDescriptor;
                full.depthBufferBits = 0; full.msaaSamples = 1;
                float scale = Godrays.ResolutionScale;
                var low = full;
                low.width = Mathf.Max(1, Mathf.CeilToInt(full.width * scale));
                low.height = Mathf.Max(1, Mathf.CeilToInt(full.height * scale));
                low.graphicsFormat = GraphicsFormat.R16G16B16A16_SFloat;
                var lowRes = new Vector4(low.width, low.height, full.width, full.height);
                var illum = UniversalRenderer.CreateRenderGraphTexture(rg, low, "godrays.illum", false, FilterMode.Point);
                var blur = UniversalRenderer.CreateRenderGraphTexture(rg, low, "godrays.blur", false, FilterMode.Point);
                var dst = UniversalRenderer.CreateRenderGraphTexture(rg, full, "godrays.composite", false, FilterMode.Bilinear);

                // 1: the raymarch (reads the scene depth and the main-light shadow map, both globals)
                using (var b = rg.AddRasterRenderPass<PassData>("FoilLab Godrays illum", out var d))
                {
                    d.m = _m; d.pass = 0; d.lowRes = lowRes;
                    b.UseTexture(res.cameraDepthTexture);
                    if (res.mainShadowsTexture.IsValid()) b.UseTexture(res.mainShadowsTexture);
                    b.UseAllGlobalTextures(true);
                    b.SetRenderAttachment(illum, 0);
                    b.SetRenderFunc((PassData p, RasterGraphContext ctx) =>
                    {
                        p.m.SetVector(LowRes, p.lowRes);
                        Blitter.BlitTexture(ctx.cmd, new Vector4(1, 1, 0, 0), p.m, p.pass);
                    });
                }
                // 2: the bilateral blur
                using (var b = rg.AddRasterRenderPass<PassData>("FoilLab Godrays blur", out var d))
                {
                    d.m = _m; d.pass = 1; d.src = illum; d.lowRes = lowRes;
                    b.UseTexture(illum);
                    b.SetRenderAttachment(blur, 0);
                    b.SetRenderFunc((PassData p, RasterGraphContext ctx) =>
                    {
                        p.m.SetVector(LowRes, p.lowRes);
                        Blitter.BlitTexture(ctx.cmd, p.src, new Vector4(1, 1, 0, 0), p.m, p.pass);
                    });
                }
                // 3: upsample and composite over the scene colour, into a new camera colour
                using (var b = rg.AddRasterRenderPass<PassData>("FoilLab Godrays composite", out var d))
                {
                    d.m = _m; d.pass = 2; d.src = res.activeColorTexture; d.aux = blur; d.lowRes = lowRes;
                    b.UseTexture(res.activeColorTexture);
                    b.UseTexture(blur);
                    b.UseTexture(res.cameraDepthTexture);
                    b.UseAllGlobalTextures(true);
                    b.SetRenderAttachment(dst, 0);
                    b.SetRenderFunc((PassData p, RasterGraphContext ctx) =>
                    {
                        p.m.SetVector(LowRes, p.lowRes);
                        p.m.SetTexture(GrTex, (RTHandle)p.aux);
                        Blitter.BlitTexture(ctx.cmd, p.src, new Vector4(1, 1, 0, 0), p.m, p.pass);
                    });
                }
                res.cameraColor = dst;
            }
        }
    }
}
