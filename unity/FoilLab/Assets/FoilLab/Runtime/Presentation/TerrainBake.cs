// TerrainBake.cs — reads Data/Baked/terrain/terrain-<quality>.bytes, the meshes terrain.js createTerrain() builds, as
// unity/tools/extract_terrain.mjs wrote them from a Node run against three r160's real source (layout in that file's
// header). Plain C#: arrays stay in the web frame and three's conventions (column-major matrices, linear colours);
// TerrainView converts them for Unity.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace FoilLab
{
    public sealed class TerrainBake
    {
        public enum Kind : byte { Mesh = 0, Instanced = 1, Points = 2 }
        [Flags] public enum Flags : uint { FrustumCulled = 1, CastShadow = 2, ReceiveShadow = 4, NearOnly = 8, NoReflect = 16, RidgeTrees = 32 }
        public enum ArrayType : byte { F32 = 0, U8 = 1, U16 = 2, U32 = 3, I8 = 4, I16 = 5, I32 = 6 }

        public sealed class Attr
        {
            public string Name; public ArrayType Type; public int ItemSize, Count, MeshPerAttribute; public bool Normalized;
            public Array Data;   // float[], byte[], ushort[], uint[], sbyte[], short[] or int[]; Count × ItemSize values
            public float[] Floats => Data as float[];
        }

        public struct Group { public int Start, Count, Material; }

        public sealed class MeshEntry
        {
            public string Name; public Kind Kind; public Flags Flags; public int RenderOrder, Material;
            public float[] Matrix;                 // 16, column-major, relative to the terrain group
            public List<Attr> Attrs = new List<Attr>();
            public uint[] Index;                   // null when unindexed (widened from u16 where the bake used it)
            public ArrayType IndexType;
            public Group[] Groups;
            public int InstanceCount;
            public float[] InstanceMatrix;         // 16 × n, column-major
            public float[] InstanceColor;          // 3 × n linear, or null
            public Attr Get(string name) { foreach (var a in Attrs) if (a.Name == name) return a; return null; }
            public string Extra = "{}";            // v2 (landmarks / buoys bakes): per-mesh JSON (nightOnly, hideBeyond, bs, buoy, part)
        }

        [Serializable]
        public sealed class MaterialInfo
        {
            public string type, name, key;
            public float[] color = { 1, 1, 1 };
            public float roughness = 1, metalness, envMapIntensity = 1, opacity = 1;
            public int side, blending = 1;
            public bool vertexColors, flatShading, transparent, depthWrite = true;
            public string json;   // the bake's JSON (ShaderMaterial uniforms are only here)
        }

        /// <summary>v2: an 8-bit DataTexture the materials name by index (row 0 = v 0, as Unity's LoadRawTextureData).</summary>
        public sealed class TextureEntry { public string Name; public int Width, Height, Channels; public bool Srgb, Repeat, Mipmaps; public byte[] Data; }

        public string Quality;
        public int Version;
        public readonly List<TextureEntry> Textures = new List<TextureEntry>();
        public string Root = "{}";   // v2: the bake's own JSON (lights, buoys)
        public readonly List<MeshEntry> Meshes = new List<MeshEntry>();
        public readonly List<MaterialInfo> Materials = new List<MaterialInfo>();
        public int RawLength; public uint RawHash;   // the decompressed stream (Golden/TerrainBake-*.txt "total bytes")

        /// <summary>Parse a bake. parseJson turns each material's JSON into a MaterialInfo (UnityEngine.JsonUtility in the
        /// runtime; null leaves only MaterialInfo.json set).</summary>
        public static TerrainBake Read(byte[] gz, Func<string, MaterialInfo> parseJson = null)
        {
            byte[] raw;
            using (var src = new GZipStream(new MemoryStream(gz), CompressionMode.Decompress))
            using (var ms = new MemoryStream()) { src.CopyTo(ms); raw = ms.ToArray(); }
            var b = new TerrainBake { RawLength = raw.Length, RawHash = Fnv(raw, 0, raw.Length) };
            var r = new BinaryReader(new MemoryStream(raw));
            if (Encoding.ASCII.GetString(r.ReadBytes(4)) != "FLTB") throw new InvalidDataException("not a terrain bake");
            b.Version = (int)r.ReadUInt32();
            if (b.Version != 1 && b.Version != 2) throw new InvalidDataException("terrain bake version");
            b.Quality = Str(r);
            int meshCount = (int)r.ReadUInt32();
            for (int k = 0; k < meshCount; k++)
            {
                var m = new MeshEntry { Name = Str(r), Kind = (Kind)r.ReadByte(), Flags = (Flags)r.ReadUInt32(), RenderOrder = r.ReadInt32() };
                m.Matrix = Floats(r, 16);
                m.Material = r.ReadUInt16();
                int na = r.ReadByte();
                for (int a = 0; a < na; a++)
                {
                    var at = new Attr { Name = Str(r), Type = (ArrayType)r.ReadByte(), ItemSize = r.ReadByte() };
                    at.Normalized = r.ReadByte() != 0; at.MeshPerAttribute = r.ReadByte(); at.Count = (int)r.ReadUInt32();
                    at.Data = ReadArray(r, at.Type, at.Count * at.ItemSize);
                    m.Attrs.Add(at);
                }
                m.IndexType = (ArrayType)r.ReadByte();
                int ni = (int)r.ReadUInt32();
                if (m.IndexType == ArrayType.U16) { m.Index = new uint[ni]; for (int i = 0; i < ni; i++) m.Index[i] = r.ReadUInt16(); }
                else if (m.IndexType == ArrayType.U32) { m.Index = new uint[ni]; for (int i = 0; i < ni; i++) m.Index[i] = r.ReadUInt32(); }
                m.Groups = new Group[r.ReadUInt32()];
                for (int g = 0; g < m.Groups.Length; g++) m.Groups[g] = new Group { Start = (int)r.ReadUInt32(), Count = (int)r.ReadUInt32(), Material = (int)r.ReadUInt32() };
                if (m.Kind == Kind.Instanced)
                {
                    m.InstanceCount = (int)r.ReadUInt32();
                    m.InstanceMatrix = Floats(r, 16 * m.InstanceCount);
                    if (r.ReadByte() != 0) m.InstanceColor = Floats(r, 3 * m.InstanceCount);
                }
                if (b.Version >= 2) m.Extra = Str(r);
                b.Meshes.Add(m);
            }
            int nm = r.ReadUInt16();
            for (int k = 0; k < nm; k++)
            {
                string j = Str(r);
                var info = parseJson != null ? parseJson(j) : new MaterialInfo();
                info.json = j;
                b.Materials.Add(info);
            }
            if (b.Version >= 2)
            {
                int nt = r.ReadUInt16();
                for (int k = 0; k < nt; k++)
                {
                    var t = new TextureEntry { Name = Str(r), Width = r.ReadUInt16(), Height = r.ReadUInt16(), Channels = r.ReadByte() };
                    t.Srgb = r.ReadByte() != 0; t.Repeat = r.ReadByte() != 0; t.Mipmaps = r.ReadByte() != 0;
                    t.Data = r.ReadBytes(t.Width * t.Height * t.Channels);
                    b.Textures.Add(t);
                }
                b.Root = Str(r);
            }
            if (r.BaseStream.Position != raw.Length) throw new InvalidDataException("terrain bake: trailing bytes");
            return b;
        }

        static string Str(BinaryReader r) { int n = r.ReadUInt16(); return Encoding.UTF8.GetString(r.ReadBytes(n)); }
        static float[] Floats(BinaryReader r, int n) { var f = new float[n]; Buffer.BlockCopy(r.ReadBytes(n * 4), 0, f, 0, n * 4); return f; }

        static Array ReadArray(BinaryReader r, ArrayType t, int n)
        {
            switch (t)
            {
                case ArrayType.F32: return Floats(r, n);
                case ArrayType.U8: return r.ReadBytes(n);
                case ArrayType.I8: { var a = new sbyte[n]; Buffer.BlockCopy(r.ReadBytes(n), 0, a, 0, n); return a; }
                case ArrayType.U16: { var a = new ushort[n]; Buffer.BlockCopy(r.ReadBytes(n * 2), 0, a, 0, n * 2); return a; }
                case ArrayType.I16: { var a = new short[n]; Buffer.BlockCopy(r.ReadBytes(n * 2), 0, a, 0, n * 2); return a; }
                case ArrayType.U32: { var a = new uint[n]; Buffer.BlockCopy(r.ReadBytes(n * 4), 0, a, 0, n * 4); return a; }
                case ArrayType.I32: { var a = new int[n]; Buffer.BlockCopy(r.ReadBytes(n * 4), 0, a, 0, n * 4); return a; }
            }
            throw new InvalidDataException("array type " + t);
        }

        /// <summary>FNV-1a 32 over bytes (extract_terrain.mjs fnv).</summary>
        public static uint Fnv(byte[] b, int off, int len)
        {
            uint h = 0x811c9dc5;
            for (int i = off; i < off + len; i++) { h ^= b[i]; h *= 16777619; }
            return h;
        }

        /// <summary>FNV-1a 32 over an array's little-endian bytes, as the bake hashed it.</summary>
        public static uint Fnv(Array a)
        {
            if (a == null) return 0;
            int size = Buffer.ByteLength(a); var tmp = new byte[size];
            Buffer.BlockCopy(a, 0, tmp, 0, size);
            return Fnv(tmp, 0, size);
        }

        /// <summary>The index in the bake's own width (u16 or u32), for hashing.</summary>
        public Array IndexAsBaked(MeshEntry m)
        {
            if (m.Index == null) return null;
            if (m.IndexType == ArrayType.U32) return m.Index;
            var s = new ushort[m.Index.Length]; for (int i = 0; i < s.Length; i++) s[i] = (ushort)m.Index[i];
            return s;
        }
    }
}
