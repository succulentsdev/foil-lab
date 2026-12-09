// HobieCrew.cs — the crew figure as boat.js's updateCrew poses it (phase 6b-3): the pose blend (tramp / hike / trapeze, mirrored on a tack),
// the torso, vest, pelvis, neck, head, cap, brim and shades, the two-bone IK arms and legs, the hands, hook and eye points the rig reads.
// Pure maths, no Unity types. Each of the 28 child meshes of boat.js's `crew` group is a Part (position, quaternion, scale in the
// group's own frame: +x forward, +y up, +z OUTBOARD; the group itself sits at GroupX/GroupY and is mirrored by GroupScaleZ), in the order
// boat.js adds them (see the index constants). Replayed against boat.js by BoatSailsParityTests (the `G` and `W` records).
using System;

namespace FoilLab.Sim
{
    public struct CrewPart
    {
        public bool Visible;
        public double Px, Py, Pz, Qx, Qy, Qz, Qw, Sx, Sy, Sz;
    }

    public sealed class HobieCrew
    {
        // child order of boat.js's crew group
        public const int Torso = 0, Vest = 1, Pelvis = 2, Neck = 3, Head = 4, Cap = 5, Brim = 6, Shades = 7;
        public const int ArmR = 8, ArmL = 12, LegR = 16, LegL = 20;          // each limb: upper rod, lower rod, shoulder/hip ball, knee/elbow ball
        public const int HandR = 24, HandL = 25, FootR = 26, FootL = 27;
        public const int PartCount = 28;

        // constants.js CREW; HULL.tramY (crew poses were authored for a tramp at y 0.45)
        const double XMin = -1.3, XMax = 0.4, TramY = 0.58;

        /// <summary>Crew-local frame: P pelvis, U torso up, F chest facing, fR/fL feet, hR (mainsheet, fwd) / hL (tiller extension, aft) hands.</summary>
        struct Pose { public double[] P, U, F, fR, fL, hR, hL; public double Lever; }
        static readonly double[][][] Defs =
        {
            new[] { new[] { 0.00, 0.56, 0.64 }, new[] { 0, 1, 0.16 }, new[] { 0.45, 0, -0.9 }, new[] { 0.58, 0.47, 0.20 }, new[] { 0.34, 0.47, 0.10 }, new[] { 0.30, 0.80, 0.32 }, new[] { -0.36, 0.72, 0.52 } },
            new[] { new[] { 0.00, 0.61, 1.04 }, new[] { 0, 0.62, 0.8 }, new[] { 0.5, 0.2, -0.8 }, new[] { 0.36, 0.49, 0.42 }, new[] { 0.12, 0.49, 0.36 }, new[] { 0.32, 0.86, 0.78 }, new[] { -0.38, 0.74, 1.08 } },
            new[] { new[] { -0.02, 0.88, 1.88 }, new[] { 0.04, 0.26, 0.97 }, new[] { 0.4, 0.9, 0 }, new[] { 0.16, 0.50, 0.97 }, new[] { -0.18, 0.50, 0.96 }, new[] { 0.30, 1.06, 1.98 }, new[] { -0.30, 0.86, 1.72 } },
        };
        static readonly double[] DefLever = { 0.6, 1.4, 2.2 };   // CREW.lever tramp / hike / trapeze

        readonly double[][] _cur = new double[7][], _tgt = new double[7][];   // P U F fR fL hR hL, each [x,y,z]
        bool _init; double _tackTimer;

        public readonly CrewPart[] Parts = new CrewPart[PartCount];
        public double GroupX, GroupY, GroupZ, GroupScaleZ = 1;
        public int Side = 1;
        public double X = -0.4, TrapW;
        /// <summary>The hand, hook and eye points in the boat frame (boat.js crewOut). Note boat.js's toBoat adds the group's x but not its y.</summary>
        public (double x, double y, double z) HandRPoint, HandLPoint, Hook, Eye;

        public HobieCrew()
        {
            for (int i = 0; i < PartCount; i++) { Parts[i].Visible = true; Parts[i].Qw = 1; Parts[i].Sx = Parts[i].Sy = Parts[i].Sz = 1; }
            for (int k = 0; k < 7; k++) { _cur[k] = (double[])Defs[0][k].Clone(); _tgt[k] = new double[3]; }
            Norm(_cur[1]); Norm(_cur[2]);
        }

        static double Clamp(double v, double lo, double hi) => Math.Min(hi, Math.Max(lo, v));
        static double Num(double v, double d) => double.IsNaN(v) || double.IsInfinity(v) ? d : v;
        static void Norm(double[] v)
        {
            double l = Math.Sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); if (l == 0) l = 1;
            v[0] /= l; v[1] /= l; v[2] /= l;
        }
        static double[] Axpy(double[] a, double[] b, double s) => new[] { a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s };
        static double[] Cross(double[] a, double[] b) => new[] { a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0] };

        /// <param name="mode">0 tramp, 1 hike, 2 trapeze</param>
        /// <param name="lever">NaN for the mode's own lever</param>
        public void Update(int mode, int side, double x, double lever, double dt)
        {
            if (mode < 0 || mode > 2) mode = 0;
            side = side < 0 ? -1 : 1;
            if (!_init) { Side = side; X = Clamp(Num(x, -0.4), XMin, XMax); }
            if (side != Side)
            {
                for (int k = 0; k < 7; k++) _cur[k][2] *= -1;   // mirror so the boat-frame position is continuous, then glide across
                Side = side; _tackTimer = 1.4;
            }
            GroupScaleZ = Side;
            var def = Defs[mode];
            double lev = Num(lever, DefLever[mode]);
            double dz = Clamp(lev - DefLever[mode], -0.3, 0.3);
            for (int k = 0; k < 7; k++) { _tgt[k][0] = def[k][0]; _tgt[k][1] = def[k][1]; _tgt[k][2] = def[k][2]; }
            Norm(_tgt[1]); Norm(_tgt[2]);
            _tgt[0][2] += dz; _tgt[5][2] += dz; _tgt[6][2] += dz;
            _tackTimer = Math.Max(0, _tackTimer - dt);
            double tau = _tackTimer > 0 ? 0.32 : 0.2;
            double kk = _init ? 1 - Math.Exp(-dt / tau) : 1;
            for (int k = 0; k < 7; k++) for (int c = 0; c < 3; c++) _cur[k][c] += (_tgt[k][c] - _cur[k][c]) * kk;
            var P = _cur[0]; var U = _cur[1]; var F = _cur[2];
            Norm(U);
            double fu = F[0] * U[0] + F[1] * U[1] + F[2] * U[2];
            F[0] -= U[0] * fu; F[1] -= U[1] * fu; F[2] -= U[2] * fu;
            if (F[0] * F[0] + F[1] * F[1] + F[2] * F[2] < 1e-6) { F[0] = 1; F[1] = 0; F[2] = 0; }
            Norm(F);
            X += (Clamp(Num(x, X), XMin, XMax) - X) * kk;
            TrapW += ((mode == 2 && _tackTimer <= 0 ? 1.0 : 0.0) - TrapW) * kk;
            _init = true;
            GroupX = X; GroupY = TramY - 0.45; GroupZ = 0;

            var R = Cross(F, U); Norm(R);
            var N = Axpy(P, U, 0.5);
            PlaceOriented(Torso, Axpy(P, U, 0.25), F, U, R, 0.72, 1, 1.15);
            PlaceOriented(Vest, Axpy(P, U, 0.31), F, U, R, 0.8, 1, 1.2);
            PlaceOriented(Pelvis, Axpy(P, U, 0.02), F, U, R, 0.85, 0.75, 1.15);
            // head
            var hc = Axpy(Axpy(N, U, 0.14), F, 0.015);
            SetRod(Neck, N, hc, 0.048);
            SetPos(Head, hc);
            PlaceOriented(Cap, Axpy(hc, U, 0.012), F, U, R, 1, 1, 1);
            PlaceOriented(Brim, Axpy(Axpy(hc, U, 0.05), F, 0.075), F, U, R, 1, 1, 0.9);
            PlaceOriented(Shades, Axpy(Axpy(hc, F, 0.095), U, 0.01), F, U, R, 1, 1, 1);
            // helm's eye: just behind the shades
            var eye = Axpy(Axpy(hc, F, 0.085), U, 0.02);
            Eye = (eye[0] + GroupX, eye[1] + GroupY, eye[2] * Side);
            // arms
            for (int ai = 0; ai < 2; ai++)
            {
                int L = ai == 0 ? ArmR : ArmL; var hand = ai == 0 ? _cur[5] : _cur[6]; double s = ai == 0 ? 1 : -1;
                var sh = Axpy(Axpy(N, R, 0.19 * s), U, -0.06);
                var pole = Axpy(new[] { 0, -0.7, 0 }, R, 0.5 * s); pole = Axpy(pole, F, -0.25);
                var e = DrawLimb(L, sh, hand, 0.29, 0.27, pole, 0.045, 0.04);
                SetPos(ai == 0 ? HandR : HandL, e);
                var pt = ToBoat(e);
                if (ai == 0) HandRPoint = pt; else HandLPoint = pt;
            }
            // legs
            for (int li = 0; li < 2; li++)
            {
                int L = li == 0 ? LegR : LegL; var foot = li == 0 ? _cur[3] : _cur[4]; double s = li == 0 ? 1 : -1;
                var hip = Axpy(Axpy(P, R, 0.095 * s), U, -0.04);
                var pole = Axpy(new[] { 0, 1.0, 0 }, F, 0.4);
                var e = DrawLimb(L, hip, foot, 0.45, 0.45, pole, 0.07, 0.055);
                var fd = new[] { F[0], 0, F[2] };
                if (fd[0] * fd[0] + fd[1] * fd[1] + fd[2] * fd[2] < 0.04) { fd[0] = 1; fd[1] = 0; fd[2] = 0; }
                Norm(fd);
                int end = li == 0 ? FootR : FootL;
                var fp = Axpy(e, fd, 0.07); fp[1] -= 0.035;
                SetPos(end, fp);
                double ang = Math.Atan2(-fd[2], fd[0]);
                Parts[end].Qx = 0; Parts[end].Qy = Math.Sin(ang / 2); Parts[end].Qz = 0; Parts[end].Qw = Math.Cos(ang / 2);   // Euler (0, ang, 0)
            }
            Hook = ToBoat(Axpy(Axpy(P, F, 0.13), U, 0.06));
        }

        (double, double, double) ToBoat(double[] p) => (p[0] + GroupX, p[1], p[2] * Side);

        void SetPos(int i, double[] p) { Parts[i].Px = p[0]; Parts[i].Py = p[1]; Parts[i].Pz = p[2]; }

        /// <summary>boat.js placeOriented: basis (F, U, R) as the rotation, uniform-free scale.</summary>
        void PlaceOriented(int i, double[] c, double[] F, double[] U, double[] R, double sx, double sy, double sz)
        {
            // Matrix4.makeBasis columns F, U, R; Quaternion.setFromRotationMatrix
            double m11 = F[0], m21 = F[1], m31 = F[2], m12 = U[0], m22 = U[1], m32 = U[2], m13 = R[0], m23 = R[1], m33 = R[2];
            double tr = m11 + m22 + m33, x, y, z, w, s;
            if (tr > 0) { s = 0.5 / Math.Sqrt(tr + 1); w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s; }
            else if (m11 > m22 && m11 > m33) { s = 2 * Math.Sqrt(1 + m11 - m22 - m33); w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s; }
            else if (m22 > m33) { s = 2 * Math.Sqrt(1 + m22 - m11 - m33); w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s; }
            else { s = 2 * Math.Sqrt(1 + m33 - m11 - m22); w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s; }
            Parts[i].Qx = x; Parts[i].Qy = y; Parts[i].Qz = z; Parts[i].Qw = w;
            SetPos(i, c);
            Parts[i].Sx = sx; Parts[i].Sy = sy; Parts[i].Sz = sz;
        }

        /// <summary>boat.js setRod: a unit rod (y 0..1) from a to b with radius r; hides itself (and keeps its last pose) when degenerate.</summary>
        void SetRod(int i, double[] a, double[] b, double r)
        {
            double dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
            double len = Math.Sqrt(dx * dx + dy * dy + dz * dz);
            if (!(len > 1e-5)) { Parts[i].Visible = false; return; }
            Parts[i].Visible = true;
            SetPos(i, a);
            dx /= len; dy /= len; dz /= len;
            // Quaternion.setFromUnitVectors(UP, dir)
            double rr = dy + 1, qx, qy, qz, qw;
            if (rr < 2.220446049250313e-16) { qx = 0; qy = -0.0; qz = 1; qw = 0; }   // r < Number.EPSILON: a half turn about z
            else { qx = dz; qy = 0; qz = -dx; qw = rr; }
            double l = Math.Sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
            if (l == 0) { qx = qy = qz = 0; qw = 1; } else { qx /= l; qy /= l; qz /= l; qw /= l; }
            Parts[i].Qx = qx; Parts[i].Qy = qy; Parts[i].Qz = qz; Parts[i].Qw = qw;
            Parts[i].Sx = r; Parts[i].Sy = len; Parts[i].Sz = r;
        }

        double[] DrawLimb(int first, double[] root, double[] target, double l1, double l2, double[] pole, double r1, double r2)
        {
            Ik2(root, target, l1, l2, pole, out var j, out var e);
            SetRod(first, root, j, r1); SetRod(first + 1, j, e, r2);
            SetPos(first + 2, root); SetPos(first + 3, j);
            return e;
        }

        /// <summary>Two-bone IK: root -> joint -> end; pole is a direction hint (boat.js ik2).</summary>
        static void Ik2(double[] root, double[] target, double l1, double l2, double[] pole, out double[] joint, out double[] end)
        {
            double[] d = { target[0] - root[0], target[1] - root[1], target[2] - root[2] };
            double dist = Math.Sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
            if (dist < 1e-6) { d = new[] { 0, -1.0, 0 }; dist = 1e-6; } else { d[0] /= dist; d[1] /= dist; d[2] /= dist; }
            double r = Clamp(dist, Math.Abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
            double a = (l1 * l1 - l2 * l2 + r * r) / (2 * r);
            double h = Math.Sqrt(Math.Max(0, l1 * l1 - a * a));
            double pd = pole[0] * d[0] + pole[1] * d[1] + pole[2] * d[2];
            double[] p = { pole[0] - d[0] * pd, pole[1] - d[1] * pd, pole[2] - d[2] * pd };
            if (p[0] * p[0] + p[1] * p[1] + p[2] * p[2] < 1e-8) { p[0] = 1 - d[0] * d[0]; p[1] = -d[0] * d[1]; p[2] = -d[0] * d[2]; }   // (1,0,0) minus its part along d
            Norm(p);
            joint = new[] { root[0] + d[0] * a + p[0] * h, root[1] + d[1] * a + p[1] * h, root[2] + d[2] * a + p[2] * h };
            end = new[] { root[0] + d[0] * r, root[1] + d[1] * r, root[2] + d[2] * r };
        }
    }
}
