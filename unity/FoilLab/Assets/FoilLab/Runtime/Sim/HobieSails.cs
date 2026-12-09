// HobieSails.cs — boat.js's Hobie 14 Turbo mast, mainsail and jib shapes and sail dynamics (phase 6b-1), line for line:
// updateSailDynamics (critically damped sheet spring, camber side, luff, camber depth), the mast (NACA 0062 section, bend
// and rotation), mainPoint / updateMain, jibPoint / updateJib, normalsInPlace and orientOutward. Pure maths in the sim's
// right-handed boat frame (+x bow, +y up, +z starboard); BoatSailsView puts it on screen. Replayed against boat.js's own
// arrays by Tests/EditMode/BoatSailsParityTests.cs (Golden/BoatSails-hobie.txt, unity/tools/extract_boat_sails.mjs).
// Also battens, telltales and the jib's furled roll (6b-3); the rigging is HobieRig, the crew still to come.
using System;

namespace FoilLab.Sim
{
    /// <summary>What boat.js update(S) reads for the sails and mast. Angles in radians, speeds in m/s, as the sim writes them.</summary>
    public struct SailInput
    {
        public double T, Dt;
        public int CrewSide;                     // S.crew.side: 1 starboard, -1 port
        public double Tws, Aws, AwaLocal;        // S.wind (m/s, m/s, rad)
        public double MainAngle, JibAngle, MainLoad, MainLuff, JibLoad, JibLuff, JibFurl;
        public bool HasTws, HasAws;              // false: boat.js's defaults (15 kt, tws)
        public bool HasJibAngle;                 // false: 0.8 x the main's shown angle
    }

    public sealed class HobieSails
    {
        // ---- RIG (constants.js) for the Hobie 14 Turbo
        const double MastX = 0.55, MastBaseY = 0.58, MastTopY = 7.36;
        const double MastR0 = 0.040, MastR1 = 0.030;
        const double MainTackY = 1.13, MainHeadY = 7.28, MainFootLen = 2.10,   // hypot(mainClew.x - mainTack.x, mainClew.z - mainTack.z)
                      MainRoach = 0.52;
        static readonly double[] JT = { 2.00, 0.74, 0 }, JH = { 0.80, 5.83, 0 }, JC = { 0.65, 1.10, 0 };
        const double CamMainBase = 0.126, CamMainTrimK = 0.025, CamMainWindK = 0.017, CamMainPosHard = 0.40, CamMainPosEased = 0.47;
        const double CamJibBase = 0.120, CamJibTrimK = 0.024, CamJibWindK = 0.016, CamJibPosHard = 0.38, CamJibPosEased = 0.44;
        const double KT = 0.514444, PI = Math.PI, D2R = Math.PI / 180, BY_LEE_HOLD = 1.5;
        static readonly double[,] Stripes = { { 0.00, 0.34 }, { 0.34, 0.55 }, { 0.55, 0.72 }, { 0.72, 0.86 }, { 0.86, 1.00 } };   // foot first (boat.js sorts by `from`)

        public const int MastRings = 34, MainCols = 13, JibRows = 13, JibCols = 9;
        const double MastLE = 0.42, MastChordK = 2.5, MainHeadChord = 0.34;

        public sealed class Sheet { public double Angle, Vel, Load = 0.5, Luff, LuffV, Lee = 1, LeeS = 1, Twist, Furl = 1, T, Depth = 0.1, P = 0.82, Trim; public bool Init; }
        public readonly Sheet Main = new Sheet { Twist = 0.15 }, Jib = new Sheet { Twist = 0.12 };
        double _awsS = -1, _gust;
        int _sdSide; double _sdByLee;
        public int ShownSide { get; private set; } = -1;
        double _mastRot, _mastBend, _lastRot = double.NaN, _lastBend = double.NaN;
        bool _mastOriented;

        // ---- geometry (float, as boat.js's Float32Arrays)
        readonly double[][] _prof;                    // NACA section [xc, y]
        readonly int _mk, _mr;
        readonly double[] _rowsV;
        public readonly int[] MastIndex, MainIndex, JibIndex;
        public readonly float[] MastPos, MainPos, JibPos, MastNormal, MainNormal, JibNormal;
        /// <summary>The main's colour bands foot first: (first triangle index, triangle-index count, from, to) for each.</summary>
        public readonly (int start, int count, double from, double to)[] MainBands;
        // battens (two strips each, +-4.5 mm off the cloth), telltales, the furled roll
        static readonly double[] BattenV = { 0.12, 0.25, 0.38, 0.51, 0.63, 0.75, 0.86, 0.94 };
        public const int BattenSeg = 12, RollRows = 20, RollSides = 10;
        const double BattenW = 0.018, BattenOff = 0.0045;
        static readonly double[] TelltaleV = { 0.42, 0.62, 0.8 };
        public readonly float[] BattenPos, BattenNormal, RollPos, RollNormal, RollColor;
        public readonly int[] BattenIndex, RollIndex;
        public readonly Rod[] Telltales = new Rod[3];
        double _rollLastF = double.NaN; bool _rollWound;
        public bool JibVisible { get; private set; } = true;
        /// <summary>The cloth shader's drive (M.sailU.uSailMotion: x pressure, y flutter) for the main and the jib.</summary>
        /// <summary>boat.js's sailCoord attribute per vertex (v along the luff 0..1, f along the chord 0..1, chord at rest, m), for the cloth shader. Static.</summary>
        public float[] MainCoord, JibCoord;
        /// <summary>boat.js's MAIN_LUFF_H and JIB_LUFF_L (the cloth shader's luff lengths, m).</summary>
        public const double MainLuffH = MainHeadY - MainTackY;
        public static readonly double JibLuffL = Math.Sqrt((JH[0] - JT[0]) * (JH[0] - JT[0]) + (JH[1] - JT[1]) * (JH[1] - JT[1]) + (JH[2] - JT[2]) * (JH[2] - JT[2]));
        public double MainPressure, MainFlutter, JibPressure, JibFlutter;
        public double MastRotation => _mastRot;
        public double MastBend => _mastBend;
        public (double x, double y, double z) Clew { get; private set; }

        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
        static double Smooth01(double t) { t = Clamp(t, 0, 1); return t * t * (3 - 2 * t); }
        static double JsRound(double x) => Math.Floor(x + 0.5);

        static double NacaT(double xc, double t) => 5 * t * (0.2969 * Math.Sqrt(xc) - 0.1260 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1036 * xc * xc * xc * xc);
        static double[][] NacaProfile(int nHalf, double t)
        {
            var o = new System.Collections.Generic.List<double[]>();
            for (int i = 0; i <= nHalf; i++) { double xc = (1 - Math.Cos(PI * i / nHalf)) / 2; o.Add(new[] { xc, Math.Max(0, NacaT(xc, t)) }); }
            for (int i = nHalf - 1; i >= 1; i--) { double xc = (1 - Math.Cos(PI * i / nHalf)) / 2; o.Add(new[] { xc, -Math.Max(0, NacaT(xc, t)) }); }
            return o.ToArray();
        }

        public HobieSails()
        {
            _prof = NacaProfile(8, 0.62); _mk = _prof.Length;
            // mast
            MastPos = new float[(MastRings * _mk + 2) * 3]; MastNormal = new float[MastPos.Length];
            var idx = new System.Collections.Generic.List<int>();
            for (int i = 0; i < MastRings - 1; i++) for (int k = 0; k < _mk; k++)
            {
                int a = i * _mk + k, b = i * _mk + (k + 1) % _mk, c = (i + 1) * _mk + (k + 1) % _mk, d = (i + 1) * _mk + k;
                idx.Add(a); idx.Add(b); idx.Add(c); idx.Add(a); idx.Add(c); idx.Add(d);
            }
            int bot = MastRings * _mk, top = bot + 1;
            for (int k = 0; k < _mk; k++)
            {
                idx.Add(k); idx.Add(bot); idx.Add((k + 1) % _mk);
                int o = (MastRings - 1) * _mk;
                idx.Add(o + k); idx.Add(o + (k + 1) % _mk); idx.Add(top);
            }
            MastIndex = idx.ToArray();
            // main rows: bands foot first, n = max(3, round(span x 25)) rows each
            var rows = new System.Collections.Generic.List<double> { 0 };
            var bands = new System.Collections.Generic.List<(int, int, double, double)>();
            int row = 0;
            for (int bi = 0; bi < Stripes.GetLength(0); bi++)
            {
                double from = Stripes[bi, 0], to = Stripes[bi, 1];
                int n = (int)Math.Max(3, JsRound((to - from) * 25));
                for (int j = 1; j <= n; j++) rows.Add(from + (to - from) * j / n);
                bands.Add((row * (MainCols - 1) * 6, n * (MainCols - 1) * 6, from, to));
                row += n;
            }
            _rowsV = rows.ToArray(); _mr = _rowsV.Length; MainBands = bands.ToArray();
            MainCoord = new float[_mr * MainCols * 3];
            for (int r = 0, o = 0; r < _mr; r++) for (int c = 0; c < MainCols; c++) { MainCoord[o++] = (float)_rowsV[r]; MainCoord[o++] = (float)c / (MainCols - 1); MainCoord[o++] = (float)MainChord(_rowsV[r]); }
            JibCoord = new float[JibRows * JibCols * 3];
            for (int r = 0, o = 0; r < JibRows; r++) for (int c = 0; c < JibCols; c++)
            {
                double v = (double)r / (JibRows - 1); var jl = Lerp(JT, JH, v); var je = Lerp(JC, JH, v);
                double dx = je[0] - jl[0], dy = je[1] - jl[1], dz = je[2] - jl[2];
                JibCoord[o++] = (float)v; JibCoord[o++] = (float)c / (JibCols - 1); JibCoord[o++] = (float)Math.Sqrt(dx * dx + dy * dy + dz * dz);
            }
            MainPos = new float[_mr * MainCols * 3]; MainNormal = new float[MainPos.Length];
            MainIndex = GridIndex(_mr, MainCols);
            JibPos = new float[JibRows * JibCols * 3]; JibNormal = new float[JibPos.Length];
            JibIndex = GridIndex(JibRows, JibCols);
            // battens: 16 strips of BattenSeg quads, each a pair of points (v - dv, v + dv) per step
            BattenPos = new float[BattenV.Length * 2 * (BattenSeg + 1) * 2 * 3]; BattenNormal = new float[BattenPos.Length];
            var bIdx = new System.Collections.Generic.List<int>();
            for (int st = 0; st < BattenV.Length * 2; st++) for (int i = 0; i < BattenSeg; i++)
            {
                int o = st * (BattenSeg + 1) * 2 + i * 2;
                bIdx.Add(o); bIdx.Add(o + 1); bIdx.Add(o + 2); bIdx.Add(o + 1); bIdx.Add(o + 3); bIdx.Add(o + 2);
            }
            BattenIndex = bIdx.ToArray();
            // the furled roll: RollRows rings of RollSides points and a tip; colours from the jib's cloth with a spiral shade
            RollPos = new float[(RollRows * RollSides + 1) * 3]; RollNormal = new float[RollPos.Length];
            RollColor = new float[RollPos.Length];
            double cr = SrgbToLinear(0xf2 / 255.0), cg = SrgbToLinear(0xc2 / 255.0), cb = SrgbToLinear(0x00 / 255.0);   // RIG.jibColor 0xf2c200 (three: sRGB -> linear)
            int q = 0;
            for (int r = 0; r < RollRows; r++) for (int k = 0; k < RollSides; k++)
            {
                double ph = 2 * PI * k / RollSides + ((double)r / (RollRows - 1)) * 34, sh = 0.72 + 0.28 * (0.5 + 0.5 * Math.Sin(ph));
                RollColor[q++] = (float)(cr * sh); RollColor[q++] = (float)(cg * sh); RollColor[q++] = (float)(cb * sh);
            }
            RollColor[q++] = (float)(cr * 0.6); RollColor[q++] = (float)(cg * 0.6); RollColor[q++] = (float)(cb * 0.6);
            var ri = new System.Collections.Generic.List<int>();
            for (int r = 0; r < RollRows - 1; r++) for (int k = 0; k < RollSides; k++)
            {
                int a = r * RollSides + k, b = r * RollSides + (k + 1) % RollSides, c = (r + 1) * RollSides + (k + 1) % RollSides, d = (r + 1) * RollSides + k;
                ri.Add(a); ri.Add(b); ri.Add(c); ri.Add(a); ri.Add(c); ri.Add(d);
            }
            int tipV = RollRows * RollSides;
            for (int k = 0; k < RollSides; k++) { ri.Add((RollRows - 1) * RollSides + k); ri.Add((RollRows - 1) * RollSides + (k + 1) % RollSides); ri.Add(tipV); }
            RollIndex = ri.ToArray();
        }

        /// <summary>three's sRGB -> linear (a hex colour read in the sRGB working space).</summary>
        static double SrgbToLinear(double c) => c < 0.04045 ? c * 0.0773993808049536 : Math.Pow(c * 0.9478672985781991 + 0.0521327014218009, 2.4);

        static int[] GridIndex(int rows, int cols)
        {
            var idx = new int[(rows - 1) * (cols - 1) * 6]; int p = 0;
            for (int r = 0; r < rows - 1; r++) for (int c = 0; c < cols - 1; c++)
            {
                int a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
                idx[p++] = a; idx[p++] = d; idx[p++] = b; idx[p++] = b; idx[p++] = d; idx[p++] = e;
            }
            return idx;
        }

        // ------------------------------------------------------------------------------------------ sail dynamics
        static void ChaseAngle(Sheet P, double target, double dt)
        {
            if (!(dt > 0) || !P.Init) { P.Angle = target; P.Vel = 0; P.Init = true; return; }
            int n = (int)Math.Max(1, Math.Ceiling(dt * 240)); double h = dt / n, w = 10;
            for (int i = 0; i < n; i++)
            {
                P.Vel = Clamp(P.Vel + (w * w * (target - P.Angle) - 2 * w * P.Vel) * h, -4.5, 4.5);
                P.Angle += P.Vel * h;
            }
        }
        static void ChaseLee(Sheet P, double fallback, double dt)
        {
            double a = P.Angle;
            double target = Math.Abs(a) > 0.06 ? Math.Sign(a) : Math.Abs(a) > 1e-4 ? a / 0.06 : fallback;
            if (!(dt > 0)) P.LeeS = target;
            else P.LeeS += Clamp(target - P.LeeS, -6 * dt, 6 * dt);
            P.Lee = P.LeeS < 0 ? -1 : 1;
        }
        double CamberTarget(Sheet P, double baseD, double trimK, double windKc, double trim, double windK, double awsKt, double t)
        {
            double depth = baseD - trimK * trim - windKc * windK;
            double fill = (0.55 + 0.45 * Smooth01(P.Load * 2.5)) * (0.35 + 0.65 * Smooth01(awsKt / 5));
            double breath = 1 + 0.35 * _gust + 0.025 * Math.Sin(t * 0.83 + 1.7 * Math.Sin(t * 0.29)) * (0.4 + 0.6 * windK);
            return depth * fill * breath;
        }
        static double DrP(double pos) => Math.Log(0.5) / Math.Log(Clamp(pos, 0.25, 0.6));

        void Dynamics(in SailInput s, int windSide, double dt, double t)
        {
            double twsKt = (s.HasTws ? s.Tws : 15 * KT) / KT;
            double aws = s.HasAws ? s.Aws : twsKt * KT;
            if (_awsS < 0 || !(dt > 0)) _awsS = aws; else _awsS += (aws - _awsS) * (1 - Math.Exp(-dt / 2.5));
            _gust = Clamp((aws - _awsS) / Math.Max(_awsS, 0.5), -0.3, 0.3);
            double awsKt = aws / KT;
            double windK = Clamp((twsKt - 6) / 12, 0, 1);
            double k = dt > 0 ? 1 - Math.Exp(-dt / 0.35) : 1;
            int tackLee = -windSide;
            if (windSide != _sdSide) { _sdSide = windSide; _sdByLee = 0; }
            double rawM = s.MainAngle;
            int physSide = Math.Abs(rawM) > 1e-3 ? Math.Sign(rawM) : tackLee;
            _sdByLee = physSide == tackLee || !(dt > 0) ? 0 : _sdByLee + dt;
            int showSide = _sdByLee > BY_LEE_HOLD ? physSide : tackLee;
            ShownSide = showSide;
            double mainT = Clamp(Math.Abs(rawM) * showSide, -1.55, 1.55);
            ChaseAngle(Main, mainT, dt);
            ChaseLee(Main, -windSide, dt);
            Main.Load = Clamp(s.MainLoad, 0, 1);
            Main.Luff = Clamp(s.MainLuff, 0, 1);
            Main.LuffV = Math.Max(Main.Luff, 0.6 * (1 - Math.Abs(Main.LeeS)));
            double trimM = Clamp(1 - (Math.Abs(mainT) - 4 * D2R) / (76 * D2R), 0, 1);
            Main.Depth += (CamberTarget(Main, CamMainBase, CamMainTrimK, CamMainWindK, trimM, windK, awsKt, t) - Main.Depth) * k;
            Main.P = DrP(CamMainPosHard + (CamMainPosEased - CamMainPosHard) * (1 - trimM));
            Main.Trim = trimM;
            double jibT = Clamp(Math.Abs(s.HasJibAngle ? s.JibAngle : mainT * 0.8) * showSide, -1.3, 1.3);
            ChaseAngle(Jib, jibT, dt);
            ChaseLee(Jib, Main.LeeS < 0 ? -1 : 1, dt);
            Jib.Load = Clamp(s.JibLoad, 0, 1);
            Jib.Luff = Clamp(s.JibLuff, 0, 1);
            Jib.LuffV = Math.Max(Jib.Luff, 0.6 * (1 - Math.Abs(Jib.LeeS)));
            double trimJ = Clamp(1 - (Math.Abs(jibT) - 7 * D2R) / (76 * D2R), 0, 1);
            Jib.Depth += (CamberTarget(Jib, CamJibBase, CamJibTrimK, CamJibWindK, trimJ, windK, awsKt, t + 1.9) - Jib.Depth) * k;
            Jib.P = DrP(CamJibPosHard + (CamJibPosEased - CamJibPosHard) * (1 - trimJ));
            Jib.Trim = trimJ;
        }

        // ------------------------------------------------------------------------------------------ update(S)
        public void Update(in SailInput s)
        {
            double dt = Clamp(double.IsFinite(s.Dt) ? s.Dt : 1 / 60.0, 0, 0.1);
            double t = double.IsFinite(s.T) ? s.T : 0;
            int windSide = s.CrewSide < 0 ? -1 : 1;
            Dynamics(s, windSide, dt, t);
            double awsK = Clamp(_awsS / KT / 14, 0.15, 1.2);
            MainPressure = Clamp((0.3 + 0.7 * Main.Load) * awsK * (1 + 1.5 * _gust), 0, 1.2); MainFlutter = Clamp((0.2 + 0.8 * Main.LuffV) * awsK, 0, 1);
            JibPressure = Clamp((0.3 + 0.7 * Jib.Load) * awsK * (1 + 1.5 * _gust), 0, 1.2); JibFlutter = Clamp((0.2 + 0.8 * Jib.LuffV) * awsK, 0, 1);

            Main.Twist = 0.05 + 0.22 * (1 - Main.Load) + 0.08 * Main.LuffV;
            Main.T = t;
            _mastRot = Clamp(Main.Angle + Main.LeeS * (0.18 + 0.32 * Main.Load) * (1 - 0.6 * Main.LuffV), -1.45, 1.45);
            _mastBend = 0.015 + 0.075 * Main.Load * (1 - Main.LuffV);
            UpdateMast();
            UpdateMain();

            Jib.Furl = Clamp(double.IsFinite(s.JibFurl) ? s.JibFurl : 1, 0, 1);
            Jib.Twist = 0.07 + 0.18 * (1 - Jib.Load) + 0.06 * Jib.LuffV;
            Jib.T = t;
            UpdateJib();
            if (Jib.Furl != _rollLastF) UpdateRoll(Jib.Furl);
            // updateJibRest: the clew ring (a stub on the stay when furled away)
            if (Jib.Furl <= 0.02)
            {
                double ax = JH[0] - JT[0], ay = JH[1] - JT[1], az = JH[2] - JT[2], al = Math.Sqrt(ax * ax + ay * ay + az * az);
                JibClew = (JT[0] + ax / al * 0.3 - 0.04, JT[1] + ay / al * 0.3, JT[2] + az / al * 0.3);
            }
            else { JibPoint(0, 1, out var jx, out var jy, out var jz); JibClew = (jx, jy, jz); }
            JibLeeSign = Jib.LeeS < 0 ? -1 : 1;
        }

        /// <summary>The jib's clew (boat frame) and the side its sheet leads to (updateJibRest).</summary>
        public (double x, double y, double z) JibClew { get; private set; }
        public int JibLeeSign { get; private set; } = 1;

        // ------------------------------------------------------------------------------------------ mast
        static double MastRadius(double h) => h < 0.55 ? MastR0 : MastR0 + (MastR1 - MastR0) * Math.Pow((h - 0.55) / 0.45, 1.3);
        const double MastH = MastTopY - MastBaseY;
        static double MastAxisX(double y, double bend) { double h = Clamp((y - MastBaseY) / MastH, 0, 1); return MastX - bend * h * h; }
        /// <summary>The mast axis at height y (x, y, 0), bent.</summary>
        public (double x, double y, double z) MastAxis(double y) => (MastAxisX(y, _mastBend), y, 0);

        void UpdateMast()
        {
            if (Math.Abs(_mastRot - _lastRot) < 2e-5 && Math.Abs(_mastBend - _lastBend) < 2e-6) return;
            _lastRot = _mastRot; _lastBend = _mastBend;
            double cr = Math.Cos(_mastRot), sr = Math.Sin(_mastRot);
            int o = 0;
            for (int i = 0; i < MastRings; i++)
            {
                double h = (double)i / (MastRings - 1), y = MastBaseY + h * MastH;
                double ax = MastAxisX(y, _mastBend);
                double c = MastRadius(h) * MastChordK;
                for (int k = 0; k < _mk; k++)
                {
                    double lx = (MastLE - _prof[k][0]) * c, lz = _prof[k][1] * c;
                    MastPos[o++] = (float)(ax + lx * cr + lz * sr);
                    MastPos[o++] = (float)y;
                    MastPos[o++] = (float)(-lx * sr + lz * cr);
                }
            }
            MastPos[o++] = (float)MastAxisX(MastBaseY, _mastBend); MastPos[o++] = (float)(MastBaseY - 0.01); MastPos[o++] = 0;
            MastPos[o++] = (float)MastAxisX(MastTopY, _mastBend); MastPos[o++] = (float)(MastTopY + 0.02); MastPos[o++] = 0;
            if (!_mastOriented) { OrientOutward(MastPos, MastIndex); _mastOriented = true; }
            NormalsInPlace(MastPos, MastIndex, MastNormal);
        }

        /// <summary>boat.js orientOutward: reverse every triangle when the signed volume is negative (once, on the mast's first build).</summary>
        static void OrientOutward(float[] p, int[] idx)
        {
            double vol = 0;
            for (int i = 0; i < idx.Length; i += 3)
            {
                int a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
                vol += p[a] * ((double)p[b + 1] * p[c + 2] - (double)p[b + 2] * p[c + 1])
                     - p[a + 1] * ((double)p[b] * p[c + 2] - (double)p[b + 2] * p[c])
                     + p[a + 2] * ((double)p[b] * p[c + 1] - (double)p[b + 1] * p[c]);
            }
            if (vol < 0) for (int i = 0; i < idx.Length; i += 3) { int t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
        }

        /// <summary>boat.js normalsInPlace: area-weighted vertex normals, accumulated in float as its Float32Array does.</summary>
        public static void NormalsInPlace(float[] p, int[] idx, float[] n)
        {
            Array.Clear(n, 0, n.Length);
            for (int i = 0; i < idx.Length; i += 3)
            {
                int a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
                double bx = p[b], by = p[b + 1], bz = p[b + 2];
                double cbx = p[c] - bx, cby = p[c + 1] - by, cbz = p[c + 2] - bz;
                double abx = p[a] - bx, aby = p[a + 1] - by, abz = p[a + 2] - bz;
                double nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
                n[a] = (float)(n[a] + nx); n[a + 1] = (float)(n[a + 1] + ny); n[a + 2] = (float)(n[a + 2] + nz);
                n[b] = (float)(n[b] + nx); n[b + 1] = (float)(n[b + 1] + ny); n[b + 2] = (float)(n[b + 2] + nz);
                n[c] = (float)(n[c] + nx); n[c + 1] = (float)(n[c + 1] + ny); n[c + 2] = (float)(n[c + 2] + nz);
            }
            for (int i = 0; i < n.Length; i += 3)
            {
                double l = Math.Sqrt((double)n[i] * n[i] + (double)n[i + 1] * n[i + 1] + (double)n[i + 2] * n[i + 2]); if (l == 0) l = 1;
                n[i] = (float)(n[i] / l); n[i + 1] = (float)(n[i + 1] / l); n[i + 2] = (float)(n[i + 2] / l);
            }
        }

        // ------------------------------------------------------------------------------------------ mainsail
        static double MainChord(double v) => MainFootLen * (1 - v) + MainHeadChord * v + MainRoach * Math.Pow(Math.Max(0, Math.Sin(PI * Math.Pow(v, 0.85))), 0.6);
        static double CamberShape(double f, double p = 0.82) => Math.Sin(PI * Math.Pow(f, p));
        static double LuffPin(double f) { double t = Math.Min(Math.Max(f / 0.15, 0), 1); return t * t * (3 - 2 * t); }
        static double MainProf(double v) => (0.82 + 0.18 * Math.Sin(PI * v)) * (1 - 0.35 * v * v * v) / 0.95625;

        /// <summary>mainPoint(v, f): the sail surface at luff-height fraction v and chord fraction f (boat frame).</summary>
        public void MainPoint(double v, double f, out double ox, out double oy, out double oz)
        {
            var SP = Main;
            double y = MainTackY + v * (MainHeadY - MainTackY);
            double h = Clamp((y - MastBaseY) / MastH, 0, 1);
            double lx = MastAxisX(y, _mastBend), lz = 0;
            double rAft = MastRadius(h) * MastChordK * (1 - MastLE) * 0.92;
            lx -= rAft * Math.Cos(_mastRot); lz += rAft * Math.Sin(_mastRot);
            double th = SP.Angle + SP.LeeS * SP.Twist * Math.Pow(v, 1.5);
            double ct = Math.Cos(th), st = Math.Sin(th);
            double c = MainChord(v);
            double L = SP.LuffV;
            double n = SP.LeeS * c * SP.Depth * MainProf(v) * (1 - 0.8 * L) * CamberShape(f, SP.P);
            double t = SP.T;
            if (L > 0.001)
            {
                double lf = Math.Pow(1 - f, 1.3);
                n -= SP.LeeS * L * c * 0.05 * lf * lf;
                n += L * (0.03 + 0.07 * L) * lf * Math.Sin(t * 13.0 + v * 9.0 - f * 6.0) * (0.6 + 0.4 * Math.Sin(t * 3.1 + v * 2.3));
            }
            n += (0.006 + 0.03 * L) * Math.Pow(f, 4) * Math.Sin(t * 8.5 + v * 7.0);
            n += SP.LeeS * 0.004 * Math.Sin(t * 1.3 + v * 2.0) * CamberShape(f);
            n *= LuffPin(f);
            ox = lx - ct * c * f + st * n; oy = y; oz = lz + st * c * f + ct * n;
        }

        void UpdateMain()
        {
            int o = 0;
            for (int r = 0; r < _mr; r++) for (int c = 0; c < MainCols; c++)
            {
                MainPoint(_rowsV[r], (double)c / (MainCols - 1), out var x, out var y, out var z);
                MainPos[o++] = (float)x; MainPos[o++] = (float)y; MainPos[o++] = (float)z;
            }
            NormalsInPlace(MainPos, MainIndex, MainNormal);
            MainPoint(0, 1, out var cx, out var cy, out var cz);
            Clew = (cx, cy, cz);
            UpdateBattens();
            UpdateTelltales();
        }

        void UpdateBattens()
        {
            int o = 0; double dv = BattenW / (MainHeadY - MainTackY);
            foreach (double bv in BattenV)
            {
                double th = Main.Angle + Main.LeeS * Main.Twist * Math.Pow(bv, 1.5);
                double nx = Math.Sin(th) * BattenOff, nz = Math.Cos(th) * BattenOff;
                for (int sgn = 1; sgn >= -1; sgn -= 2) for (int i = 0; i <= BattenSeg; i++)
                {
                    double f = 0.02 + 0.98 * i / BattenSeg;
                    MainPoint(bv - dv, f, out var x, out var y, out var z); BattenPos[o++] = (float)(x + nx * sgn); BattenPos[o++] = (float)y; BattenPos[o++] = (float)(z + nz * sgn);
                    MainPoint(bv + dv, f, out x, out y, out z); BattenPos[o++] = (float)(x + nx * sgn); BattenPos[o++] = (float)y; BattenPos[o++] = (float)(z + nz * sgn);
                }
            }
            NormalsInPlace(BattenPos, BattenIndex, BattenNormal);
        }

        /// <summary>Telltales stream aft off the leech (rods of radius 6 mm).</summary>
        void UpdateTelltales()
        {
            for (int i = 0; i < TelltaleV.Length; i++)
            {
                double v = TelltaleV[i];
                MainPoint(v, 1, out var ax, out var ay, out var az);
                double th = Main.Angle + Main.LeeS * Main.Twist * Math.Pow(v, 1.5);
                double fl = (0.05 + 0.25 * Main.LuffV) * Math.Sin(Main.T * 11 + v * 20);
                Telltales[i] = new Rod(ax, ay, az, ax - Math.Cos(th + fl) * 0.2, ay - 0.02 - 0.06 * Main.LuffV, az + Math.Sin(th + fl) * 0.2, 0.006);
            }
        }

        /// <summary>updateRoll: the furled jib wound on the stay, thicker toward the foot; rebuilt only when the furl changes.</summary>
        void UpdateRoll(double F)
        {
            _rollLastF = F;
            double ax = JH[0] - JT[0], ay = JH[1] - JT[1], az = JH[2] - JT[2], al = Math.Sqrt(ax * ax + ay * ay + az * az); ax /= al; ay /= al; az /= al;
            // rE1 = normalize(jAxis x (0,0,1)), rE2 = normalize(jAxis x rE1)
            double e1x = ay, e1y = -ax, e1z = 0, l1 = Math.Sqrt(e1x * e1x + e1y * e1y + e1z * e1z); e1x /= l1; e1y /= l1; e1z /= l1;
            double e2x = ay * e1z - az * e1y, e2y = az * e1x - ax * e1z, e2z = ax * e1y - ay * e1x, l2 = Math.Sqrt(e2x * e2x + e2y * e2y + e2z * e2z); e2x /= l2; e2y /= l2; e2z /= l2;
            int o = 0; double spin = (1 - F) * 40;
            for (int r = 0; r < RollRows; r++)
            {
                double v = (double)r / (RollRows - 1);
                var jl = Lerp(JT, JH, v);
                double rad = 0.009 + (1 - F) * 0.05 * Math.Pow(1 - v, 0.85);
                for (int k = 0; k < RollSides; k++)
                {
                    double a = 2 * PI * k / RollSides + spin, c = Math.Cos(a), s = Math.Sin(a);
                    RollPos[o++] = (float)(jl[0] + (e1x * c + e2x * s) * rad);
                    RollPos[o++] = (float)(jl[1] + (e1y * c + e2y * s) * rad);
                    RollPos[o++] = (float)(jl[2] + (e1z * c + e2z * s) * rad);
                }
            }
            RollPos[o++] = (float)(JH[0] + ax * 0.03); RollPos[o++] = (float)(JH[1] + ay * 0.03); RollPos[o++] = (float)(JH[2] + az * 0.03);
            if (!_rollWound)
            {   // open at the foot: one quad decides the winding (outward normal ~ radial), once
                NormalsInPlace(RollPos, RollIndex, RollNormal);
                int vi = RollSides * 3;   // boat.js reads vertex ROLL_K * 3
                var at = Lerp(JT, JH, 3.0 / (RollRows - 1));
                double d = RollNormal[vi * 3] * (RollPos[vi * 3] - at[0]) + RollNormal[vi * 3 + 1] * (RollPos[vi * 3 + 1] - at[1]) + RollNormal[vi * 3 + 2] * (RollPos[vi * 3 + 2] - at[2]);
                if (d < 0) for (int i = 0; i < RollIndex.Length; i += 3) { int t = RollIndex[i + 1]; RollIndex[i + 1] = RollIndex[i + 2]; RollIndex[i + 2] = t; }
                _rollWound = true;
            }
            NormalsInPlace(RollPos, RollIndex, RollNormal);
        }

        // ------------------------------------------------------------------------------------------ jib
        static double[] Lerp(double[] a, double[] b, double t) => new[] { a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t };

        void JibPoint(double v, double f, out double ox, out double oy, out double oz)
        {
            var P = Jib;
            var jl = Lerp(JT, JH, v); var je = Lerp(JC, JH, v);
            double cx = je[0] - jl[0], cy = je[1] - jl[1], cz = je[2] - jl[2];
            double chordLen = Math.Sqrt(cx * cx + cy * cy + cz * cz);
            // jAxis = normalize(jibHead - jibTack); rotate the chord about it (three's applyAxisAngle)
            double ax = JH[0] - JT[0], ay = JH[1] - JT[1], az = JH[2] - JT[2], al = Math.Sqrt(ax * ax + ay * ay + az * az); ax /= al; ay /= al; az /= al;
            double ang = P.Angle + P.LeeS * P.Twist * Math.Pow(v, 1.4), ca = Math.Cos(ang), sa = Math.Sin(ang);
            double kx = ay * cz - az * cy, ky = az * cx - ax * cz, kz = ax * cy - ay * cx, kd = (ax * cx + ay * cy + az * cz) * (1 - ca);
            double rx = cx * ca + kx * sa + ax * kd, ry = cy * ca + ky * sa + ay * kd, rz = cz * ca + kz * sa + az * kd;
            // _jn = jAxis x rotated chord, normalised when long enough
            double nx = ay * rz - az * ry, ny = az * rx - ax * rz, nz = ax * ry - ay * rx;
            double nl2 = nx * nx + ny * ny + nz * nz;
            if (nl2 > 1e-10) { double nl = Math.Sqrt(nl2); nx /= nl; ny /= nl; nz /= nl; }
            double F = P.Furl, cl = chordLen * F, L = P.LuffV;
            double n = P.LeeS * cl * P.Depth * (1.075 - 0.15 * v) * (1 - 0.8 * L) * CamberShape(f, P.P);
            if (L > 0.001)
            {
                double lf = Math.Pow(1 - f, 1.2);
                n += L * (0.025 + 0.055 * L) * lf * Math.Sin(P.T * 14 + v * 10 - f * 5) * (0.6 + 0.4 * Math.Sin(P.T * 2.7 + v));
                n -= P.LeeS * L * cl * 0.05 * lf * lf;
            }
            n += (0.004 + 0.02 * L) * Math.Pow(f, 4) * Math.Sin(P.T * 9 + v * 6);
            n *= LuffPin(f);
            ox = jl[0] + rx * (f * F) + nx * n; oy = jl[1] + ry * (f * F) + ny * n; oz = jl[2] + rz * (f * F) + nz * n;
        }

        void UpdateJib()
        {
            JibVisible = Jib.Furl > 0.02;
            if (!JibVisible) return;
            int o = 0;
            for (int r = 0; r < JibRows; r++) for (int c = 0; c < JibCols; c++)
            {
                JibPoint((double)r / (JibRows - 1), (double)c / (JibCols - 1), out var x, out var y, out var z);
                JibPos[o++] = (float)x; JibPos[o++] = (float)y; JibPos[o++] = (float)z;
            }
            NormalsInPlace(JibPos, JibIndex, JibNormal);
        }
    }
}
