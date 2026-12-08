// PaletteParityTests.cs — Palette.cs against palette.js run with three r160's real maths (unity/tools/extract_fw.mjs ->
// gen_palette.py -> Golden/Palette.txt): every Sky picker look, three looks under two app.js water looks, the phone
// grade (setCpuGrade) and a time-of-day lerp. Colours, numbers and the sun direction to 1e-9; the 64 fog-ramp bytes exact.
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class PaletteParityTests
    {
        static readonly Dictionary<string, (Dictionary<string, int> c, Dictionary<string, double> n)> Water = new Dictionary<string, (Dictionary<string, int>, Dictionary<string, double>)>
        {
            ["alpine"] = (new Dictionary<string, int> { ["waterNear"] = 0x2fa8b0, ["waterFar"] = 0x1a5f8c }, null),
            ["glass"] = (null, new Dictionary<string, double> { ["waterFlat"] = 0.45 }),
        };

        static double[] Nums(string line) { var p = line.Split(' '); var o = new double[p.Length - 1]; for (int i = 1; i < p.Length; i++) o[i - 1] = double.Parse(p[i], CultureInfo.InvariantCulture); return o; }

        [Test]
        public void LooksMatchPaletteJs()
        {
            var lines = File.ReadAllLines(Path.Combine(Golden.Dir, "Palette.txt"));
            Assert.That(lines.Length % 5, Is.EqualTo(0));
            int checkedLooks = 0;
            for (int i = 0; i < lines.Length; i += 5)
            {
                var h = lines[i].Split(' ');
                string preset = h[1], water = h[2]; bool grade = h[3] == "1";
                var p = new Palette();
                p.SetCpuGrade(grade);
                if (preset.StartsWith("tod")) p.SetTimeOfDay(double.Parse(preset.Substring(3), CultureInfo.InvariantCulture));
                else
                {
                    p.ApplyPreset(preset);
                    if (water != "-") p.SetWaterLook(Water[water].c, Water[water].n);
                }
                string tag = lines[i];
                var c = Nums(lines[i + 1]); var n = Nums(lines[i + 2]); var s = Nums(lines[i + 3]); var r = Nums(lines[i + 4]);
                for (int k = 0; k < PaletteData.CKeys.Length; k++)
                    for (int j = 0; j < 3; j++) Assert.That(p.C[k][j], Is.EqualTo(c[k * 3 + j]).Within(1e-9), $"{tag}: {PaletteData.CKeys[k]}[{j}]");
                for (int k = 0; k < PaletteData.NKeys.Length; k++) Assert.That(p.N[k], Is.EqualTo(n[k]).Within(1e-9), $"{tag}: {PaletteData.NKeys[k]}");
                for (int j = 0; j < 3; j++) Assert.That(p.SunDir[j], Is.EqualTo(s[j]).Within(1e-9), $"{tag}: sunDir[{j}]");
                for (int j = 0; j < Palette.RampW * 4; j++) Assert.That((double)p.Ramp[j], Is.EqualTo(r[j]), $"{tag}: ramp[{j}]");
                checkedLooks++;
            }
            Assert.That(checkedLooks, Is.EqualTo(24));
        }
    }
}
