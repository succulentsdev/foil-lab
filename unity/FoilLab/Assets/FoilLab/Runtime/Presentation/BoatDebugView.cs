// BoatDebugView.cs — a light procedural boat drawn straight from the simulation's own geometry: hull sections from
// HullParams, every force segment of the foils and rudders as a chord-wide ribbon (they move with the AC75 arms / AC50 and
// IMOCA boards and the rudder angle), mast, main and jib swung to the sim's sheet angles, and the crew's CG. It is the
// Phase 2 check that the port stands, steers and flies the right way up; boat.js's detailed model and the glb boats
// replace it in the rendering phase. All geometry is authored in the sim's right-handed boat frame and converted once
// (SimToUnity: z mirrored, winding reversed).
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    [RequireComponent(typeof(Transform))]
    public sealed class BoatDebugView : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] Material hullMaterial, foilMaterial, sailMaterial, rigMaterial, crewMaterial;
        [SerializeField, Range(6, 32)] int hullStations = 16;

        Transform _root;
        Mesh _foils, _sails;
        Vector3[] _foilVerts, _sailVerts;
        Transform _crew;

        void OnEnable() { if (runner != null) runner.Rebuilt += Rebuild; }
        void OnDisable() { if (runner != null) runner.Rebuilt -= Rebuild; }
        void Start() { if (runner != null && runner.Sim != null) Rebuild(); }

        /// <summary>BoatBakeView calls this after it shows or hides the baked hull.</summary>
        public void RebuildIfNeeded() { if (isActiveAndEnabled && runner != null && runner.Sim != null) Rebuild(); }

        Material Mat(Material m, Color c)
        {
            if (m != null) return m;
            var sh = Shader.Find("FoilLab/BoatLit") ?? Shader.Find("Universal Render Pipeline/Lit");   // three's lighting + tone mapping
            var mat = new Material(sh);
            var lc = c.linear;
            if (mat.HasProperty("_BaseColor")) mat.SetVector("_BaseColor", new Vector4(lc.r, lc.g, lc.b, 1));
            return mat;
        }

        Transform Part(string name, Mesh mesh, Material mat)
        {
            var go = new GameObject(name);
            go.transform.SetParent(_root, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            go.AddComponent<MeshRenderer>().sharedMaterial = mat;
            return go.transform;
        }

        void Rebuild()
        {
            if (_root != null) Destroy(_root.gameObject);
            _root = new GameObject("BoatDebug").transform;
            _root.SetParent(transform, false);
            var sim = runner.Sim; var b = sim.Boat;

            var baked = GetComponent<BoatBakeView>();   // phase 6a: boat.js's own Hobie hull replaces the stand-in
            var cv = GetComponent<ClassBoatView>();   // phase 7a: a class boat's own model replaces every stand-in part
            bool cls = cv != null && cv.ReplacesDebug;
            if (!cls && (baked == null || !baked.ReplacesDebugHull)) Part("Hulls", HullMesh(b), Mat(hullMaterial, new Color(0.93f, 0.92f, 0.89f)));
            var sv = GetComponent<BoatSailsView>();   // phase 6b-1: boat.js's mast and sails replace the stand-in rig and sails
            bool realRig = sv != null && sv.ReplacesDebugRig;
            Part("Rig", RigMesh(b), Mat(rigMaterial, new Color(0.12f, 0.16f, 0.22f))).gameObject.SetActive(!realRig && !cls);

            int nSeg = sim.MainSegments.Count + sim.RudderSegments.Count;
            _foilVerts = new Vector3[nSeg * 8];
            _foils = QuadMesh("Foils", nSeg);
            Part("Foils", _foils, Mat(foilMaterial, new Color(0.58f, 0.64f, 0.72f))).gameObject.SetActive(!cls && (baked == null || !baked.ReplacesDebugHull));   // 6b-2: boat.js's foil sets and rudders replace the ribbons

            _sailVerts = new Vector3[16];
            _sails = QuadMesh("Sails", 2);   // each sail a quad with its leech corner doubled (a triangle)
            Part("Sails", _sails, Mat(sailMaterial, new Color(0.95f, 0.76f, 0.1f))).gameObject.SetActive(!realRig && !cls);

            var crew = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            Destroy(crew.GetComponent<Collider>());
            crew.name = "CrewCG";
            crew.transform.SetParent(_root, false);
            crew.transform.localScale = Vector3.one * Mathf.Clamp((float)b.Hull.Length * 0.06f, 0.25f, 1.2f);
            crew.GetComponent<MeshRenderer>().sharedMaterial = Mat(crewMaterial, new Color(0.91f, 0.38f, 0.17f));
            var rv = GetComponent<BoatRigView>();   // phase 6b-3: boat.js's crew figure replaces the CG ball
            if ((rv != null && rv.ReplacesDebugCrew) || cls) crew.SetActive(false);
            _crew = crew.transform;
            UpdateDynamic();
        }

        /// <summary>A mesh of n quads drawn from both sides: vertices 0–3 the front face, 4–7 a copy for the back face
        /// (separate vertices, so each side gets its own normal).</summary>
        static Mesh QuadMesh(string name, int quads)
        {
            var m = new Mesh { name = name };
            m.MarkDynamic();
            m.vertices = new Vector3[quads * 8];
            var t = new int[quads * 12];
            for (int q = 0; q < quads; q++)
            {
                int o = q * 8, i = q * 12;
                // right-handed: front (0,1,2)(0,2,3), back on the copy (4,6,5)(4,7,6); reversed for Unity below
                t[i] = o; t[i + 1] = o + 1; t[i + 2] = o + 2; t[i + 3] = o; t[i + 4] = o + 2; t[i + 5] = o + 3;
                t[i + 6] = o + 4; t[i + 7] = o + 6; t[i + 8] = o + 5; t[i + 9] = o + 4; t[i + 10] = o + 7; t[i + 11] = o + 6;
            }
            SimToUnity.FlipWinding(t);
            m.triangles = t;
            m.bounds = new Bounds(Vector3.zero, Vector3.one * 200);
            return m;
        }

        void PutQuad(Vector3[] vs, ref int vi, Vector3 a, Vector3 b, Vector3 c, Vector3 d)
        {
            vs[vi] = a; vs[vi + 1] = b; vs[vi + 2] = c; vs[vi + 3] = d;
            vs[vi + 4] = a; vs[vi + 5] = b; vs[vi + 6] = c; vs[vi + 7] = d;
            vi += 8;
        }

        // ---- hulls: lofted sections from keel (rockered) to sheer, half-width tapering to the ends ----
        Mesh HullMesh(BoatParams b)
        {
            var h = b.Hull;
            var centres = new List<double>();
            if (h.Count >= 2) { centres.Add(-h.CentreZ); centres.Add(h.CentreZ); } else centres.Add(0);
            double halfW = h.Count >= 2 ? h.MaxHalfWidth * (h.Length / 4.27) : h.BeamOverall / 2;
            const int ring = 10;
            var v = new List<Vector3>(); var tris = new List<int>();
            foreach (double zc in centres)
            {
                int start = v.Count;
                for (int i = 0; i <= hullStations; i++)
                {
                    double u = (double)i / hullStations, x = -h.HalfLength + 2 * h.HalfLength * u;
                    double xr = x / h.HalfLength;
                    double keel = (x >= 0 ? h.RockerBow : h.RockerStern) * xr * xr;
                    double sheer = h.Depth + 0.5 * (x >= 0 ? h.RockerBow : h.RockerStern) * xr * xr;
                    double w = halfW * System.Math.Sqrt(System.Math.Max(0.02, 1 - System.Math.Pow(System.Math.Abs(xr), x >= 0 ? 2.2 : 4.0)));
                    for (int k = 0; k < ring; k++)
                    {
                        double a = System.Math.PI * k / (ring - 1);   // 0 = starboard sheer, π/2 = keel, π = port sheer
                        double z = zc + w * System.Math.Cos(a);
                        double y = keel + (sheer - keel) * (1 - System.Math.Sin(a));
                        v.Add(SimToUnity.Point(x, y, z));
                    }
                }
                for (int i = 0; i < hullStations; i++)
                    for (int k = 0; k < ring - 1; k++)
                    {
                        int a0 = start + i * ring + k, a1 = a0 + 1, b0 = a0 + ring, b1 = b0 + 1;
                        // right-handed, outward: (a0, a1, b0) (a1, b1, b0)
                        tris.Add(a0); tris.Add(a1); tris.Add(b0);
                        tris.Add(a1); tris.Add(b1); tris.Add(b0);
                    }
                // deck
                for (int i = 0; i < hullStations; i++)
                {
                    int s0 = start + i * ring, p0 = s0 + ring - 1, s1 = s0 + ring, p1 = p0 + ring;
                    tris.Add(s0); tris.Add(s1); tris.Add(p0);   // deck, facing up
                    tris.Add(s1); tris.Add(p1); tris.Add(p0);
                }
            }
            var t = tris.ToArray();
            SimToUnity.FlipWinding(t);
            var m = new Mesh { name = "Hulls" };
            m.SetVertices(v); m.triangles = t; m.RecalculateNormals(); m.RecalculateBounds();
            return m;
        }

        // ---- mast as a thin square tube ----
        Mesh RigMesh(BoatParams b)
        {
            var r = b.Rig; double rad = System.Math.Max(0.04, (r.MastTopY - r.MastBaseY) * 0.006);
            var v = new List<Vector3>(); var tris = new List<int>();
            double[,] c = { { rad, rad }, { -rad, rad }, { -rad, -rad }, { rad, -rad } };
            for (int k = 0; k < 4; k++) { v.Add(SimToUnity.Point(r.MastX + c[k, 0], r.MastBaseY, c[k, 1])); v.Add(SimToUnity.Point(r.MastX + c[k, 0], r.MastTopY, c[k, 1])); }
            for (int k = 0; k < 4; k++)
            {
                int a0 = 2 * k, a1 = a0 + 1, b0 = 2 * ((k + 1) % 4), b1 = b0 + 1;
                tris.Add(a0); tris.Add(a1); tris.Add(b0); tris.Add(b0); tris.Add(a1); tris.Add(b1);
            }
            var t = tris.ToArray(); SimToUnity.FlipWinding(t);
            var m = new Mesh { name = "Rig" }; m.SetVertices(v); m.triangles = t; m.RecalculateNormals(); m.RecalculateBounds();
            return m;
        }

        void LateUpdate()
        {
            if (runner == null || runner.Sim == null || _root == null) return;
            runner.GetInterpolatedPose(out var pos, out var rot);
            _root.SetPositionAndRotation(pos, rot);
            UpdateDynamic();
        }

        static V3 RotY(V3 p, double px, double pz, double a)   // three.js rotation.y about a vertical line through (px, pz)
        {
            double dx = p.x - px, dz = p.z - pz, c = System.Math.Cos(a), s = System.Math.Sin(a);
            return new V3(px + dx * c + dz * s, p.y, pz - dx * s + dz * c);
        }

        void SegQuad(FoilSegment s, bool turn, double angle, ref int vi)
        {
            V3 a = s.A, bb = s.B; double lead = 0.35 * s.Chord, trail = 0.65 * s.Chord;
            V3 a0 = new V3(a.x + lead, a.y, a.z), a1 = new V3(a.x - trail, a.y, a.z), b1 = new V3(bb.x - trail, bb.y, bb.z), b0 = new V3(bb.x + lead, bb.y, bb.z);
            if (turn && !s.Elevator)
            {
                a0 = RotY(a0, a.x, a.z, angle); a1 = RotY(a1, a.x, a.z, angle);
                b1 = RotY(b1, a.x, a.z, angle); b0 = RotY(b0, a.x, a.z, angle);
            }
            PutQuad(_foilVerts, ref vi, SimToUnity.Point(a0), SimToUnity.Point(a1), SimToUnity.Point(b1), SimToUnity.Point(b0));
        }

        void UpdateDynamic()
        {
            var sim = runner.Sim; var b = sim.Boat; var o = sim.Out;
            // foils: every force segment as a ribbon, chord along x (leading edge 35 % ahead of the line)
            int vi = 0;
            double rudderAngle = -sim.St.Delta;   // app.js: S.rudder = −rudderDeg
            var main = sim.MainSegments; var rud = sim.RudderSegments;
            for (int i = 0; i < main.Count; i++) SegQuad(main[i], false, 0, ref vi);
            for (int i = 0; i < rud.Count; i++) SegQuad(rud[i], true, rudderAngle, ref vi);
            _foils.SetVertices(_foilVerts);
            _foils.RecalculateNormals();

            // sails: main from the mast, jib from the forestay, clews swung to the sim's sheet angles (+ = to starboard)
            var r = b.Rig;
            double foot = System.Math.Max(0.8, (r.MastX - r.MainCE.x) * 3.0), footY = r.MastBaseY + 0.08 * (r.MastTopY - r.MastBaseY);
            double am = o.MainAngle;
            Vector3 tackM = SimToUnity.Point(r.MastX, footY, 0), headM = SimToUnity.Point(r.MastX, r.MastTopY * 0.985, 0);
            Vector3 clewM = SimToUnity.Point(r.MastX - foot * System.Math.Cos(am), footY, foot * System.Math.Sin(am));
            double tackX = r.MastX + (r.JibCE.x - r.MastX) * 2.4, jFoot = (tackX - r.MastX) * 1.05, aj = o.JibAngle, jf = o.JibFurl;
            double headY = r.MastBaseY + (r.MastTopY - r.MastBaseY) * 0.78;
            Vector3 tackJ = SimToUnity.Point(tackX, footY, 0), headJ = SimToUnity.Point(r.MastX + 0.04, headY, 0);
            Vector3 clewJ = SimToUnity.Point(tackX - jf * jFoot * System.Math.Cos(aj), footY, jf * jFoot * System.Math.Sin(aj));
            int si = 0;
            PutQuad(_sailVerts, ref si, tackM, headM, clewM, clewM);
            PutQuad(_sailVerts, ref si, tackJ, headJ, clewJ, clewJ);
            _sails.SetVertices(_sailVerts);
            _sails.RecalculateNormals();

            var c = sim.St.Crew;
            _crew.localPosition = SimToUnity.Point(c.x, c.y, c.z);
        }
    }
}
