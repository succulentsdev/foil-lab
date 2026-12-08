// WakeFieldParityTests.cs — WakeFieldStepper against wakefield.js step() (tests/_unity_wake_golden.mjs records every
// substep's sim uniforms from the real module on the same scripted scenario: Golden/WakeSteps.txt, WakePublish.txt).
using System;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class WakeFieldParityTests
    {
        [Test]
        public void PhaseOfMatchesWakefieldJs()
        {
            // wakefield.js phaseOf: h = 7; h = (h * 31 + charCode) % 9973 per character; (h % 628) / 100
            Assert.AreEqual(1.94, WakeFieldStepper.PhaseOf("pSM0".AsSpan()), 1e-12);
            Assert.AreEqual(1.95, WakeFieldStepper.PhaseOf("pSM1".AsSpan()), 1e-12);
        }

        [Test]
        public void StepperMatchesWakefieldJs()
        {
            var (_, steps) = Golden.Load("WakeSteps");
            var (_, pub) = Golden.Load("WakePublish");
            var st = new WakeFieldStepper(small: false);
            Assert.AreEqual(1024, st.N);
            Assert.AreEqual(64.0, st.W);
            var src = new WakeSource[8];
            int row = 0;
            for (int frame = 0; frame < 60; frame++)
            {
                double dt = 1.0 / 60 + (frame % 7) * 0.004 - (frame == 20 ? 0.03 : 0);
                double cx = 0.37 * frame + (frame >= 40 ? 100 : 0), cz = -0.21 * frame;
                int n = 2 + frame % 4;
                for (int i = 0; i < n; i++)
                    src[i] = new WakeSource
                    {
                        Id = i, Phase = WakeFieldStepper.PhaseOf(("pSM" + i).AsSpan()),
                        X = cx + i * 0.8 + 0.05 * frame, Z = cz - i * 0.3, R = 0.17, Push = 24 * (0.5 + 0.1 * i), Foam = 13.2, Bub = 12, Osc = 0.65,
                    };
                st.Step(dt, cx, cz, src, n);
                var p = pub[frame];
                Assert.AreEqual(p[3], st.Substeps, "substeps, frame " + frame);
                Assert.AreEqual(p[1], st.OriginX, 1e-9, "originX, frame " + frame);
                Assert.AreEqual(p[2], st.OriginZ, 1e-9, "originZ, frame " + frame);
                for (int k = 0; k < st.Substeps; k++, row++)
                {
                    var r = steps[row];
                    Assert.AreEqual(frame, (int)r[0]); Assert.AreEqual(k, (int)r[1]);
                    Assert.AreEqual(r[2], st.ShiftX[k], "shiftX f" + frame + " k" + k);
                    Assert.AreEqual(r[3], st.ShiftY[k], "shiftY f" + frame + " k" + k);
                    Assert.AreEqual(r[4], st.Time[k], 1e-6 * (1 + r[4]), "time f" + frame + " k" + k);
                    Assert.AreEqual((int)r[5], st.SourceCount);
                    for (int i = 0; i < st.SourceCount; i++)
                        for (int c = 0; c < 4; c++)
                        {
                            int b = (k * WakeFieldStepper.MaxSources + i) * 4 + c;
                            double a = r[6 + i * 8 + c], bb = r[6 + i * 8 + 4 + c];
                            Assert.AreEqual(a, st.SrcA[b], 1e-6 * (1 + Math.Abs(a)), $"srcA[{i}].{"xyzw"[c]} f{frame} k{k}");
                            Assert.AreEqual(bb, st.SrcB[b], 1e-6 * (1 + Math.Abs(bb)), $"srcB[{i}].{"xyzw"[c]} f{frame} k{k}");
                        }
                }
            }
            Assert.AreEqual(steps.Count, row, "every recorded substep replayed");
        }
    }
}
