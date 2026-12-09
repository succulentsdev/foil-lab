// MeshKit.cs — merged vertex-coloured boxes for hand-built props. Authored in the web frame (x east, y up, z south, right-handed);
// output is Unity world (z mirrored, winding flipped to match). 24 verts per box, flat normals via RecalculateNormals on split verts.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace FoilLab
{
    public sealed class MeshKit
    {
        readonly List<Vector3> _v = new List<Vector3>(); readonly List<Color> _c = new List<Color>(); readonly List<int> _i = new List<int>();
        public int Boxes { get; private set; }
        Vector2 _o; float _cs = 1, _sn;

        /// <summary>Everything added after this is rotated by yaw about y (from +x toward +z) and moved to origin (web x, z): author in a local frame.</summary>
        public void SetFrame(Vector2 origin, float yaw) { _o = origin; _cs = Mathf.Cos(yaw); _sn = Mathf.Sin(yaw); }
        /// <summary>The web-frame position of a local (x, z).</summary>
        public Vector2 ToWeb(float x, float z) => new Vector2(x * _cs - z * _sn + _o.x, x * _sn + z * _cs + _o.y);
        Vector3 R(Vector3 v) => new Vector3(v.x * _cs - v.z * _sn, v.y, v.x * _sn + v.z * _cs);

        /// <summary>Box centred at c (web frame), orthonormal right-handed axes ex, ey, ez (ex x ey = ez), half extents h along them.</summary>
        public void Box(Vector3 c, Vector3 ex, Vector3 ey, Vector3 ez, Vector3 h, Color color)
        {
            c = R(c) + new Vector3(_o.x, 0, _o.y);
            Vector3[] ax = { R(ex) * h.x, R(ey) * h.y, R(ez) * h.z };
            for (int axis = 0; axis < 3; axis++)
                for (int sign = -1; sign <= 1; sign += 2)
                {
                    var n = ax[axis] * sign; var a = ax[(axis + 1) % 3]; var b = ax[(axis + 2) % 3];
                    if (sign < 0) { var t = a; a = b; b = t; }                       // keeps a x b along the outward normal
                    int i0 = _v.Count;
                    _v.Add(M(c + n - a - b)); _v.Add(M(c + n + a - b)); _v.Add(M(c + n + a + b)); _v.Add(M(c + n - a + b));
                    for (int k = 0; k < 4; k++) _c.Add(color);
                    _i.Add(i0); _i.Add(i0 + 2); _i.Add(i0 + 1); _i.Add(i0); _i.Add(i0 + 3); _i.Add(i0 + 2);
                }
            Boxes++;
        }

        /// <summary>Box yawed about y (angle in the x-z plane, from +x toward +z), the pier's frame.</summary>
        public void BoxYaw(Vector3 c, float yaw, Vector3 half, Color color)
        {
            float cs = Mathf.Cos(yaw), sn = Mathf.Sin(yaw);
            Box(c, new Vector3(cs, 0, sn), Vector3.up, new Vector3(-sn, 0, cs), half, color);
        }

        /// <summary>Square-section beam of side 2*r from a to b (web frame).</summary>
        public void Beam(Vector3 a, Vector3 b, float r, Color color)
        {
            var d = b - a; float len = d.magnitude; if (len < 1e-4f) return;
            var ex = d / len; var up = Mathf.Abs(ex.y) > 0.95f ? Vector3.right : Vector3.up;
            var ez = Vector3.Cross(ex, up).normalized; var ey = Vector3.Cross(ez, ex);   // ex x ey = ez
            Box((a + b) * 0.5f, ex, ey, ez, new Vector3(len * 0.5f, r, r), color);
        }

        static Vector3 M(Vector3 p) => new Vector3(p.x, p.y, -p.z);   // web -> Unity

        public Mesh ToMesh(string name)
        {
            var m = new Mesh { name = name, indexFormat = IndexFormat.UInt32 };
            m.SetVertices(_v); m.SetColors(_c); m.SetTriangles(_i, 0);
            m.RecalculateNormals(); m.RecalculateBounds();
            return m;
        }
    }
}
