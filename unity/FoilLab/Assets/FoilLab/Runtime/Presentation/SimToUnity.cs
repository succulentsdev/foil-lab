// SimToUnity.cs — the one place the web build's right-handed frame meets Unity's left-handed one.
//
// Web (three.js) world: right-handed, +y up, calm lake y = 0, wind blowing toward −z. The simulation stays in that frame
// (FoilLab.Sim is untouched math). Unity: left-handed, +y up. The conversion is a mirror of z:
//   point / direction   (x, y, z)        -> (x, y, −z)
//   quaternion          (qx, qy, qz, qw) -> (−qx, −qy, qz, qw)
//   Euler angles        rotations about x and y change sign, about z keep it
//   triangle winding    reversed (the mirror turns every face inside out; Unity's clockwise front face then matches)
// Boat-local frame: sim +x bow, +y up, +z starboard -> Unity +X bow, +Y up, −Z starboard (+Z is port in Unity).
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    public static class SimToUnity
    {
        public static Vector3 Point(double x, double y, double z) => new Vector3((float)x, (float)y, (float)-z);
        public static Vector3 Point(V3 p) => new Vector3((float)p.x, (float)p.y, (float)-p.z);
        public static Vector3 Direction(V3 d) => Point(d);

        /// <summary>Unity point back to the sim / web frame.</summary>
        public static V3 ToSim(Vector3 p) => new V3(p.x, p.y, -p.z);

        /// <summary>
        /// The boat's attitude exactly as app.js builds it — euler.set(roll, heading, pitch, 'YZX'), so R = Ry(ψ)·Rz(θ)·Rx(φ) —
        /// then mirrored into Unity's frame.
        /// </summary>
        public static Quaternion BoatRotation(double roll, double heading, double pitch)
        {
            double c1 = System.Math.Cos(roll / 2), c2 = System.Math.Cos(heading / 2), c3 = System.Math.Cos(pitch / 2);
            double s1 = System.Math.Sin(roll / 2), s2 = System.Math.Sin(heading / 2), s3 = System.Math.Sin(pitch / 2);
            // three.js Quaternion.setFromEuler, order 'YZX'
            double qx = s1 * c2 * c3 + c1 * s2 * s3;
            double qy = c1 * s2 * c3 + s1 * c2 * s3;
            double qz = c1 * c2 * s3 - s1 * s2 * c3;
            double qw = c1 * c2 * c3 - s1 * s2 * s3;
            return new Quaternion((float)-qx, (float)-qy, (float)qz, (float)qw);
        }

        /// <summary>Boat origin (keel line, midships) and attitude in the Unity scene from a sim step.</summary>
        public static void BoatPose(SimOutput o, out Vector3 position, out Quaternion rotation)
        {
            position = Point(o.Px, o.Ride, o.Pz);
            rotation = BoatRotation(o.Roll, o.Heading, o.Pitch);
        }

        /// <summary>Rotation about the boat's vertical axis by a three.js rotation.y angle (rad), in Unity's frame.</summary>
        public static Quaternion YawLocal(double threeRotationY) => Quaternion.AngleAxis((float)(-threeRotationY * SimMath.R2D), Vector3.up);

        /// <summary>World direction the true wind blows toward (web: −z), in Unity.</summary>
        public static Vector3 WindTravel => new Vector3(0, 0, 1);

        /// <summary>Reverse every triangle in place (for geometry authored in the right-handed frame).</summary>
        public static void FlipWinding(int[] tris)
        {
            for (int i = 0; i + 2 < tris.Length; i += 3) { int t = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = t; }
        }
    }
}
