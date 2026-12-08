// WakeFieldView.cs — the GPU half of wakefield.js: two ARGBHalf targets (R height m, G velocity m/step, B foam, A
// bubbles), ping-ponged by WakeSim.shader once per 90 Hz substep that WakeFieldStepper planned. Each substep's uniforms
// are recorded as globals in one command buffer, executed straight away, so every blit sees its own values.
// EnvironmentView owns it and hands the result to the water (uWake, uWakeOrigin, uWakeSize, uWakeTexel, uWakeOn).
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class WakeFieldView : System.IDisposable
    {
        public readonly WakeFieldStepper Stepper;
        public RenderTexture Current => _a;
        public bool Supported { get; }

        readonly Material _sim;
        readonly CommandBuffer _cmd = new CommandBuffer { name = "FoilLab Wake Field" };
        readonly Vector4[] _srcA = new Vector4[WakeFieldStepper.MaxSources], _srcB = new Vector4[WakeFieldStepper.MaxSources];
        RenderTexture _a, _b;

        static readonly int IdPrev = Shader.PropertyToID("uPrev"), IdN = Shader.PropertyToID("uN"), IdShift = Shader.PropertyToID("uShift"),
            IdC2 = Shader.PropertyToID("uC2"), IdDamp = Shader.PropertyToID("uDamp"), IdNu = Shader.PropertyToID("uNu"),
            IdSpring = Shader.PropertyToID("uSpring"), IdDt = Shader.PropertyToID("uDt"), IdFoamK = Shader.PropertyToID("uFoamK"),
            IdBubK = Shader.PropertyToID("uBubK"), IdSteep = Shader.PropertyToID("uSteep"), IdDx = Shader.PropertyToID("uDx"),
            IdSrcN = Shader.PropertyToID("uSrcN"), IdSrcA = Shader.PropertyToID("uSrcA"), IdSrcB = Shader.PropertyToID("uSrcB"),
            IdTime = Shader.PropertyToID("uTime");

        /// <summary>small: wakefield.js 'small' (screen under 700 px or ≤ 4 cores): 512 texels over 48 m.</summary>
        public WakeFieldView(bool small, Shader simShader)
        {
            Stepper = new WakeFieldStepper(small);
            // wakefield.js gives up without half-float colour targets (no field: the water keeps its shader contacts)
            Supported = simShader != null && simShader.isSupported && SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.ARGBHalf);
            if (!Supported) return;
            _sim = new Material(simShader) { name = "FoilLab Wake Sim (runtime)", hideFlags = HideFlags.HideAndDontSave };
            _a = MakeTarget("A"); _b = MakeTarget("B");
            // constants (wakefield.js simU), set once on the material
            var s = Stepper;
            _sim.SetFloat(IdN, s.N); _sim.SetFloat(IdC2, (float)s.C2); _sim.SetFloat(IdDamp, (float)s.Damp);
            _sim.SetFloat(IdNu, (float)s.Nu); _sim.SetFloat(IdSpring, (float)s.Spring); _sim.SetFloat(IdDt, (float)WakeFieldStepper.DT);
            _sim.SetFloat(IdFoamK, (float)s.FoamK); _sim.SetFloat(IdBubK, (float)s.BubK); _sim.SetFloat(IdSteep, (float)s.Steep);
            _sim.SetFloat(IdDx, (float)s.Dx);
        }

        RenderTexture MakeTarget(string tag)
        {
            var rt = new RenderTexture(Stepper.N, Stepper.N, 0, RenderTextureFormat.ARGBHalf, RenderTextureReadWrite.Linear)
            {
                name = "FoilLab Wake " + tag, filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp,
                useMipMap = false, autoGenerateMips = false, hideFlags = HideFlags.HideAndDontSave,
            };
            rt.Create();
            return rt;
        }

        /// <summary>One frame: plan the substeps from the driver's sources, run them, swap.</summary>
        public void Step(WaterUniformDriver d)
        {
            if (!Supported) return;
            var s = Stepper;
            s.Step(d.Dt, d.WakeCentreX, d.WakeCentreZ, d.WakeSources, d.WakeCount);
            if (!s.ClearPending && s.Substeps == 0) return;
            _cmd.Clear();
            if (s.ClearPending)
            {
                _cmd.SetRenderTarget(_a); _cmd.ClearRenderTarget(false, true, Color.clear);
                _cmd.SetRenderTarget(_b); _cmd.ClearRenderTarget(false, true, Color.clear);
                s.ClearPending = false;
            }
            _cmd.SetGlobalFloat(IdSrcN, s.SourceCount);
            for (int k = 0; k < s.Substeps; k++)
            {
                for (int i = 0; i < WakeFieldStepper.MaxSources; i++)
                {
                    int b = (k * WakeFieldStepper.MaxSources + i) * 4;
                    _srcA[i] = new Vector4(s.SrcA[b], s.SrcA[b + 1], s.SrcA[b + 2], s.SrcA[b + 3]);
                    _srcB[i] = new Vector4(s.SrcB[b], s.SrcB[b + 1], s.SrcB[b + 2], s.SrcB[b + 3]);
                }
                _cmd.SetGlobalVectorArray(IdSrcA, _srcA);   // copied into the command buffer when recorded
                _cmd.SetGlobalVectorArray(IdSrcB, _srcB);
                _cmd.SetGlobalFloat(IdTime, s.Time[k]);
                _cmd.SetGlobalVector(IdShift, new Vector4(s.ShiftX[k], s.ShiftY[k], 0, 0));
                _cmd.SetGlobalTexture(IdPrev, _a);
                _cmd.Blit(_a, _b, _sim);
                (_a, _b) = (_b, _a);
            }
            Graphics.ExecuteCommandBuffer(_cmd);
        }

        /// <summary>wakefield.js publish(): what the water samples.</summary>
        public void Publish(Material water)
        {
            if (!Supported || !Stepper.Published) { water.SetFloat("uWakeOn", 0); return; }
            water.SetTexture("uWake", _a);
            water.SetVector("uWakeOrigin", new Vector4((float)Stepper.OriginX, (float)Stepper.OriginZ, 0, 0));
            water.SetFloat("uWakeSize", (float)Stepper.W);
            water.SetFloat("uWakeTexel", 1f / Stepper.N);
            water.SetFloat("uWakeOn", 1);
        }

        public void Clear() => Stepper.Clear();

        public void Dispose()
        {
            _cmd.Release();
            if (_a != null) { _a.Release(); Object.Destroy(_a); }
            if (_b != null) { _b.Release(); Object.Destroy(_b); }
            if (_sim != null) Object.Destroy(_sim);
        }
    }
}
