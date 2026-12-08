// ShoreFieldParityTests.cs — the baked CdA shore field as Unity decodes it, and env.js shoreFarField() on it
// (tests/_unity_shore_golden.mjs: byte-exact PNG decode in Node, checksums, the far field: Golden/ShoreFar.txt).
using System.IO;
using NUnit.Framework;

namespace FoilLab.Tests
{
    public class ShoreFieldParityTests
    {
        static string Baked(string name) => Path.Combine(Golden.Dir, "..", "..", "..", "Data", "Baked", name);

        [Test]
        public void BakedShoreFieldDecodesExactlyAndFarFieldMatchesEnvJs()
        {
            var lines = File.ReadAllLines(Path.Combine(Golden.Dir, "ShoreFar.txt"));
            var head = lines[0].Split(' ');
            long sum = long.Parse(head[System.Array.IndexOf(head, "rgbaSum") + 1]);
            long hash = long.Parse(head[System.Array.IndexOf(head, "rgbaHash") + 1].TrimEnd(';'));

            var rgba = EnvironmentView.DecodeShorePng(File.ReadAllBytes(Baked("shore-field.png.bytes")));
            Assert.AreEqual(ShoreField.Res * ShoreField.Res * 4, rgba.Length);
            long s = 0, h = 7;
            foreach (var b in rgba) { s += b; h = (h * 31 + b) % 1000000007; }
            Assert.AreEqual(sum, s, "decoded byte sum (premultiplied or colour-converted decode?)");
            Assert.AreEqual(hash, h, "decoded byte order (rows must run along +z, top row of the file first)");

            var field = new ShoreField(rgba, ShoreField.ReadSdf(File.ReadAllBytes(Baked("shore-sdf.bin.bytes"))));
            Assert.AreEqual(256, field.FarRes);
            for (int J = 0; J < field.FarRes; J++)
            {
                var row = lines[1 + J];
                for (int I = 0; I < field.FarRes; I++)
                    Assert.AreEqual(System.Convert.ToByte(row.Substring(I * 2, 2), 16), field.Far[J * field.FarRes + I], $"far field ({I}, {J})");
            }
        }
    }
}
