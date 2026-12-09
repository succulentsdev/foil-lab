// BoatCrewDraw.cs — draws HobieCrew's 28 parts (phase 6b-3) as Unity primitives under a parent transform, driven by BoatRigView each frame.
// Each part is boat.js's mesh placed by its recorded position / quaternion / scale in the crew group's frame; the group is mirrored by the
// tack side. Boat frame -> Unity mirrors z, so a part's Unity transform is: position (x, y, -z) of the group-composed point, rotation
// (qx, qy, qz, qw) when the group is mirrored (side -1) or (-qx, -qy, qz, qw) when it is not, scale (sx, sy, side * sz) times the
// geometry's own size. The negative scale of a mirrored group flips the part's winding, which Unity's renderer handles.
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class BoatCrewDraw
    {
        enum Kind { Rod, Sphere, Capsule, Cylinder, Box, Cap }
        readonly Transform[] _t = new Transform[HobieCrew.PartCount];
        readonly Vector3[] _base = new Vector3[HobieCrew.PartCount];
        readonly bool[] _rod = new bool[HobieCrew.PartCount];
        readonly List<Object> _owned = new List<Object>();

        static Color Hex(int rgb) => ((Color)new Color32((byte)(rgb >> 16 & 255), (byte)(rgb >> 8 & 255), (byte)(rgb & 255), 255)).linear;

        public BoatCrewDraw(Transform parent, Shader sh, Mesh unitRod)
        {
            Material Mat(int hex, float rough, float metal, bool twoSided = false)
            {
                var c = Hex(hex); var m = new Material(sh) { name = "crew " + hex.ToString("x6") };
                m.SetVector("_BaseColor", new Vector4(c.r, c.g, c.b, 1)); m.SetFloat("_Roughness", rough); m.SetFloat("_Metalness", metal); m.SetFloat("_EnvIntensity", 1);
                m.SetFloat("_Cull", twoSided ? (float)CullMode.Off : (float)CullMode.Back);
                _owned.Add(m); return m;
            }
            // constants.js COLORS.crewSuit / crewVest / crewSkin; boat.js cap and shades; look.js crewRoughness 0.8, black 0x151515
            var suit = Mat(0x2b3440, 0.8f, 0f); var vest = Mat(0xe8622c, 0.6f, 0f); var skin = Mat(0xd9a066, 0.75f, 0f);
            var cap = Mat(0x14213d, 0.7f, 0f, true); var shades = Mat(0x151515, 0.15f, 0.6f);
            Mesh prim(PrimitiveType t) { var g = GameObject.CreatePrimitive(t); var m = g.GetComponent<MeshFilter>().sharedMesh; Object.Destroy(g); return m; }
            var sphere = prim(PrimitiveType.Sphere); var capsule = prim(PrimitiveType.Capsule); var cyl = prim(PrimitiveType.Cylinder); var cube = prim(PrimitiveType.Cube);
            var capMesh = CapMesh(0.112f, 16, 6, 0.9f * Mathf.PI / 2); _owned.Add(capMesh);

            void Part(int i, string name, Kind k, Mesh mesh, Material mat, Vector3 b)
            {
                var go = new GameObject(name); go.transform.SetParent(parent, false);
                go.AddComponent<MeshFilter>().sharedMesh = mesh; var mr = go.AddComponent<MeshRenderer>(); mr.sharedMaterial = mat;
                mr.shadowCastingMode = ShadowCastingMode.On;
                _t[i] = go.transform; _base[i] = b; _rod[i] = k == Kind.Rod;
            }
            Vector3 S(float r) => Vector3.one * (2 * r);                                       // Unity's sphere has radius 0.5
            Vector3 Cap(float r, float len) => new Vector3(2 * r, (len + 2 * r) / 2, 2 * r);   // Unity's capsule: radius 0.5, height 2
            Part(HobieCrew.Torso, "torso", Kind.Capsule, capsule, suit, Cap(0.13f, 0.26f));
            Part(HobieCrew.Vest, "vest", Kind.Capsule, capsule, vest, Cap(0.14f, 0.17f));
            Part(HobieCrew.Pelvis, "pelvis", Kind.Sphere, sphere, suit, S(0.13f));
            Part(HobieCrew.Neck, "neck", Kind.Rod, unitRod, skin, Vector3.one);
            Part(HobieCrew.Head, "head", Kind.Sphere, sphere, skin, S(0.105f));
            Part(HobieCrew.Cap, "cap", Kind.Cap, capMesh, cap, Vector3.one);
            Part(HobieCrew.Brim, "brim", Kind.Cylinder, cyl, cap, new Vector3(0.14f, 0.005f, 0.14f));   // r .07, h .01 (Unity: r .5, h 2)
            Part(HobieCrew.Shades, "shades", Kind.Box, cube, shades, new Vector3(0.03f, 0.035f, 0.15f));
            foreach (var (first, nm) in new[] { (HobieCrew.ArmR, "armR"), (HobieCrew.ArmL, "armL"), (HobieCrew.LegR, "legR"), (HobieCrew.LegL, "legL") })
            {
                Part(first, nm + "A", Kind.Rod, unitRod, suit, Vector3.one); Part(first + 1, nm + "B", Kind.Rod, unitRod, suit, Vector3.one);
                Part(first + 2, nm + "J0", Kind.Sphere, sphere, suit, S(0.05f)); Part(first + 3, nm + "J1", Kind.Sphere, sphere, suit, S(0.045f));
            }
            Part(HobieCrew.HandR, "handR", Kind.Sphere, sphere, skin, S(0.042f)); Part(HobieCrew.HandL, "handL", Kind.Sphere, sphere, skin, S(0.042f));
            Part(HobieCrew.FootR, "footR", Kind.Box, cube, cap, new Vector3(0.24f, 0.07f, 0.095f)); Part(HobieCrew.FootL, "footL", Kind.Box, cube, cap, new Vector3(0.24f, 0.07f, 0.095f));
        }

        /// <summary>boat.js's cap: SphereGeometry(r, widthSegs, heightSegs, 0, TAU, 0, thetaLength), wound outward for Unity.</summary>
        static Mesh CapMesh(float r, int ws, int hs, float thetaLength)
        {
            var v = new List<Vector3>(); var t = new List<int>();
            for (int iy = 0; iy <= hs; iy++)
                for (int ix = 0; ix <= ws; ix++)
                {
                    float th = iy / (float)hs * thetaLength, ph = ix / (float)ws * 2 * Mathf.PI;
                    v.Add(new Vector3(-r * Mathf.Cos(ph) * Mathf.Sin(th), r * Mathf.Cos(th), -r * Mathf.Sin(ph) * Mathf.Sin(th)));   // z mirrored for Unity
                }
            void Tri(int a, int b, int c)
            {
                // a sphere about the origin: a face is outward when its (Unity, clockwise) normal points along its centroid
                var n = Vector3.Cross(v[b] - v[a], v[c] - v[a]); var cen = v[a] + v[b] + v[c];
                if (Vector3.Dot(n, cen) < 0) { t.Add(a); t.Add(c); t.Add(b); } else { t.Add(a); t.Add(b); t.Add(c); }
            }
            for (int iy = 0; iy < hs; iy++)
                for (int ix = 0; ix < ws; ix++)
                {
                    int a = iy * (ws + 1) + ix, b = a + ws + 1;
                    if (iy != 0) Tri(a, b, a + 1);
                    Tri(b, b + 1, a + 1);
                }
            var m = new Mesh { name = "crew cap" }; m.SetVertices(v); m.SetTriangles(t, 0); m.RecalculateNormals(); m.RecalculateBounds();
            return m;
        }

        public void SetActive(bool on) { foreach (var tr in _t) if (tr != null) tr.gameObject.SetActive(on); }

        public void Apply(HobieCrew c)
        {
            float s = c.GroupScaleZ < 0 ? -1 : 1;
            for (int i = 0; i < HobieCrew.PartCount; i++)
            {
                var p = c.Parts[i]; var tr = _t[i];
                if (tr.gameObject.activeSelf != p.Visible) tr.gameObject.SetActive(p.Visible);
                if (!p.Visible) continue;
                tr.localPosition = new Vector3((float)(c.GroupX + p.Px), (float)(c.GroupY + p.Py), -(float)(c.GroupZ + s * p.Pz));
                tr.localRotation = s < 0 ? new Quaternion((float)p.Qx, (float)p.Qy, (float)p.Qz, (float)p.Qw) : new Quaternion(-(float)p.Qx, -(float)p.Qy, (float)p.Qz, (float)p.Qw);
                var b = _base[i];
                tr.localScale = new Vector3((float)p.Sx * b.x, (float)p.Sy * b.y, s * (float)p.Sz * b.z);
            }
        }

        public void Destroy() { foreach (var o in _owned) if (o != null) Object.Destroy(o); }
    }
}
