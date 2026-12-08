// CameraRig.cs — cameras.js createCameraRig for Unity: the Follow, Foil ('bow'), First-person ('fpv') and Orbit presets
// with the web's smoothing. All rig maths runs in the web frame (as cameras.js), and the final pose is mirrored into Unity
// (SimToUnity). Ported: critically damped steps (critStep), the target spring and the (azimuth, elevation, log distance)
// offset spring that makes glides arc round the boat, the smoothed heading / tack side / true-wind side, the narrow-screen
// back-off (fitW), the speed FOV, the water clamp, the skim shake, the look-at slerp, the per-preset FOV glide, and orbit
// (mouse drag to orbit, wheel to dolly, OrbitControls' limits and damping; carried along with the boat).
// PlayIntro: cameras.js's opening shot (INTRO keyframes in the smoothed-heading frame, smootherstep + Catmull-Rom, the
// takeoff wait, a drag hands over to Orbit). Not ported: the helm station of boat.js's model (fpv uses cameras.js's fallback,
// the windward crew station, until the detailed boat arrives).
using System;
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    [DefaultExecutionOrder(50)]   // after SimRunner, before EnvironmentView (100), which reads the camera
    public sealed class CameraRig : MonoBehaviour
    {
        public enum Preset { Follow, Bow, Fpv, Orbit, Intro }
        [SerializeField] SimRunner runner;
        [SerializeField] Camera cam;
        [SerializeField] Preset preset = Preset.Follow;
        [SerializeField] bool shake;
        [SerializeField] bool manageFov = true;
        [Tooltip("Play cameras.js's opening shot on start (app.js plays it on load)")] [SerializeField] bool introOnLoad = true;

        struct Cfg { public double omega, hOmega, fov, minY, speedFov, hfov, roll, pitch; }
        // cameras.js CFG
        static readonly Cfg[] CFG =
        {
            new Cfg { omega = 4.0, hOmega = 3.0, fov = 54, minY = 0.15, speedFov = 4 },                    // follow
            new Cfg { omega = 4.5, hOmega = 9.0, fov = 60, minY = 0.25 },                                  // bow
            new Cfg { omega = 22.0, hOmega = 12.0, fov = 74, hfov = 96, minY = 0.08, roll = 0.35, pitch = 0.6 },   // fpv
            new Cfg { omega = 4.0, hOmega = 3.0, fov = 50, minY = 0.15 },                                  // orbit
            new Cfg { omega = 5.0, hOmega = 2.5, fov = 50, minY = 0.22 },                                  // intro
        };
        // cameras.js FOLLOW
        const double FDist = 7.2, FAz = 42, FCamY = 3.0, FFlyY = 0.6, FTgtAhead = 0.7, FTgtY = 1.8, FTgtLee = 0.35, FFitW = 5.2, FFitFrac = 0.86;
        const double D2R = System.Math.PI / 180, DefaultGlide = 1.2, FoilTipY = -0.85;

        SimOutput _o;
        Preset _active;
        bool _init;
        double _transitionT = 1e9, _glideOmega = 6 / DefaultGlide, _glideTime = DefaultGlide * 1.35, _prevMinY, _clock, _speedK;
        double _hS, _hV, _sideS = 1, _sideV, _windS = 1, _windV, _fovS = 54, _fovV;
        double _az, _el, _lr, _vaz, _vel, _vlr;              // OffsetSpring
        Vector3 _tgtX, _tgtV;                                // Spring3 (rel target)
        Vector3 _curTarget, _lastBoat; bool _haveLastBoat;
        // orbit
        bool _orbitLive; Vector3? _orbitCamOff, _orbitTgtOff; Vector3 _orbitTarget; double _oAz, _oEl, _oDist, _oVaz, _oVel; double _lastH;
        Vector3 _camWeb;                                     // camera position, web frame
        Quaternion _camRotU;                                 // camera rotation, Unity frame

        public Preset Current { get => preset; set => preset = value; }

        void OnEnable() { if (runner != null) runner.Stepped += OnStep; }
        void OnDisable() { if (runner != null) runner.Stepped -= OnStep; }
        void OnStep(SimOutput o) => _o = o;
        void Start() { if (cam == null) cam = Camera.main; _active = preset; _prevMinY = CFG[(int)preset].minY; if (introOnLoad) PlayIntro(); }
        void Update()
        {
            if (FoilLabInput.Pressed(FoilLabInput.K.C)) preset = (Preset)(((int)(preset == Preset.Intro ? Preset.Orbit : preset) + 1) % 4);   // C: next camera
            // a real drag (> 6 px) stops the intro and hands the view to Orbit where it is
            if (_intro && FoilLabInput.Dragging) { _dragPx += FoilLabInput.MouseDelta.magnitude * 10; if (_dragPx > 6) { preset = Preset.Orbit; SetPreset(Preset.Orbit); GoLive(); } }
            else _dragPx = 0;
        }
        float _dragPx;

        // ---- intro (cameras.js INTRO / playIntro) ----
        // keys: [a fwd, y, c windward, ride k] in the smoothed-heading frame, or the named poses
        static readonly object FoilCam = "foilCam", FoilAim = "foil", FollowCam = "followCam", FollowTgt = "followTgt";
        static double[] K(double a, double y, double c, double k = 0) => new[] { a, y, c, k };
        struct Leg { public double dur; public object[] cam, tgt; }
        static readonly double MFX = Foils.MAIN_FOIL_X;
        static readonly Leg Wide = new Leg { dur = 1.6, cam = new object[] { K(-56, 30, 22), K(-56, 30, 22) }, tgt = new object[] { K(16, 0.4, 0), K(16, 0.4, 0) } };
        static readonly Leg Swoop = new Leg { dur = 10.0,
            cam = new object[] { K(-56, 30, 22), K(-42, 17, 16), K(-27, 7.5, 9), K(-15.5, 3.0, 3.6), K(-10, 2.2, 1.6, 0.6) },
            tgt = new object[] { K(16, 0.4, 0), K(10, 0.6, 0), K(4.5, 0.85, 0), K(1.4, 1.0, 0, 1), K(0.6, 1.0, 0, 1) } };
        const double TakeoffMin = 1.2, TakeoffMax = 12.0, TakeoffFlight = 0.35, HoldFoil = 2.6, ToFollow = 0.8;
        static readonly Leg SternOrbit = new Leg { dur = 6.5,
            cam = new object[] { K(-10, 2.2, 1.6, 0.6), K(-9.6, 1.9, -1.8, 0.6), K(-6.8, 1.4, -6.4, 0.7), K(MFX - 1.2, 0.85, -5.6, 0.75), FoilCam },
            tgt = new object[] { K(0.6, 1.0, 0, 1), K(0.4, 1.0, 0, 1), K(0.4, 0.9, -0.2, 1), K(MFX * 0.6, 0.55, -0.5, 1), FoilAim } };
        static readonly Leg BowPass = new Leg { dur = 6.5,
            cam = new object[] { FoilCam, K(MFX + 4.2, 1.0, -3.6, 0.8), K(7.6, 1.7, -0.4, 0.8), K(5.6, 2.3, 4.8, 0.8) },
            tgt = new object[] { FoilAim, K(0.8, 0.7, -0.9, 1), K(0.5, 1.0, 0, 1), K(0.3, 1.2, 0, 1) } };
        static readonly Leg SideArc = new Leg { dur = 5.5,
            cam = new object[] { K(5.6, 2.3, 4.8, 0.8), K(0.6, 2.7, 7.4, 0.7), K(-3.6, 3.0, 6.8, 0.6), FollowCam },
            tgt = new object[] { K(0.3, 1.2, 0, 1), K(0.4, 1.5, 0, 1), K(0.6, 1.7, 0, 1), FollowTgt } };
        bool _intro; string _iPhase = ""; double _iT;

        /// <summary>cameras.js playIntro: the opening shot from the wide view (snaps there), ending in Follow.</summary>
        public void PlayIntro()
        {
            preset = Preset.Intro; SetPreset(Preset.Intro, 2.0); _init = false;
            _intro = true; _iPhase = "wide"; _iT = 0;
        }

        static double Ease(double u) { u = u < 0 ? 0 : u > 1 ? 1 : u; return u * u * u * (u * (u * 6 - 15) + 10); }
        static Vector3 Catmull(Vector3[] pts, int count, double u)
        {
            int n = count - 1; double f = Math.Min(Math.Max(u, 0), 1) * n; int i = Math.Min((int)Math.Floor(f), n - 1); double t = f - i;
            Vector3 p0 = pts[Math.Max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.Min(i + 2, n)];
            double t2 = t * t, t3 = t2 * t; var o = new Vector3();
            for (int k = 0; k < 3; k++)
                o[k] = (float)(0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3));
            return o;
        }
        Vector3 Key(object k, double ride)
        {
            double w = _sideS, lee = -_sideS;
            if (ReferenceEquals(k, FoilAim)) return new Vector3((float)MFX, (float)((ride + FoilTipY) * 0.5 + 0.05), (float)(lee * Foils.MOUNT_Z * 0.95));
            if (ReferenceEquals(k, FoilCam)) { double az = lee * 52 * D2R; return new Vector3((float)(MFX + 3.0 * Math.Cos(az)), (float)(0.32 + 0.75 * Math.Max(0, ride + 0.1)), (float)(3.0 * Math.Sin(az))); }
            if (ReferenceEquals(k, FollowCam)) { FollowRel(ride, out var c, out _); return c; }
            if (ReferenceEquals(k, FollowTgt)) { FollowRel(ride, out _, out var t); return t; }
            var a = (double[])k;
            return new Vector3((float)a[0], (float)(a[1] + a[3] * Math.Max(0, ride)), (float)(w * a[2]));
        }
        readonly Vector3[] _ip = new Vector3[6], _it = new Vector3[6];
        void IntroPath(Leg P, double u, double ride, Vector3 boat, out Vector3 desPos, out Vector3 desTgt)
        {
            double e = Ease(u); int n = P.cam.Length;
            for (int i = 0; i < n; i++) { _ip[i] = Key(P.cam[i], ride); _it[i] = Key(P.tgt[i], ride); }
            desPos = RelToWorld(Catmull(_ip, n, e), boat, _hS);
            desTgt = RelToWorld(Catmull(_it, n, e), boat, _hS);
        }
        void IntroPose(Vector3 boat, double ride, out Vector3 p, out Vector3 t)
        {
            switch (_iPhase)
            {
                case "wide": IntroPath(Wide, 0, ride, boat, out p, out t); return;
                case "swoop": IntroPath(Swoop, _iT / Swoop.dur, ride, boat, out p, out t); return;
                case "takeoff": IntroPath(Swoop, 1, ride, boat, out p, out t); return;
                case "sternOrbit": IntroPath(SternOrbit, _iT / SternOrbit.dur, ride, boat, out p, out t); return;
                case "holdFoil": IntroPath(SternOrbit, 1, ride, boat, out p, out t); return;
                case "bowPass": IntroPath(BowPass, _iT / BowPass.dur, ride, boat, out p, out t); return;
                default: IntroPath(SideArc, _iT / SideArc.dur, ride, boat, out p, out t); return;
            }
        }
        void StepIntro(SimOutput o, double dt)
        {
            _iT += dt;
            void Next(string p) { _iPhase = p; _iT = 0; }
            switch (_iPhase)
            {
                case "wide": if (_iT >= Wide.dur) Next("swoop"); break;
                case "swoop": if (_iT >= Swoop.dur) Next("takeoff"); break;
                case "takeoff": if ((_iT >= TakeoffMin && o.Flight > TakeoffFlight) || _iT >= TakeoffMax) Next("sternOrbit"); break;
                case "sternOrbit": if (_iT >= SternOrbit.dur) Next("holdFoil"); break;
                case "holdFoil": if (_iT >= HoldFoil) Next("bowPass"); break;
                case "bowPass": if (_iT >= BowPass.dur) Next("sideArc"); break;
                case "sideArc": if (_iT >= SideArc.dur) { _intro = false; _iPhase = ""; preset = Preset.Follow; SetPreset(Preset.Follow, ToFollow); } break;
            }
        }

        static double Clamp(double v, double a, double b) => v < a ? a : v > b ? b : v;
        static double WrapPi(double a) { a = (a + System.Math.PI) % (2 * System.Math.PI); if (a < 0) a += 2 * System.Math.PI; return a - System.Math.PI; }

        /// <summary>cameras.js critStep: exact critically damped step toward a fixed target.</summary>
        public static void CritStep(ref double x, ref double v, double target, double omega, double dt)
        {
            double y0 = x - target, e = System.Math.Exp(-omega * dt), k = v + omega * y0;
            double y = (y0 + k * dt) * e, nv = (v - omega * k * dt) * e;
            x = target + y; v = nv;
        }

        // smoothed-heading frame: forward (cos h, 0, -sin h), starboard (sin h, 0, cos h)
        static Vector3 RelToWorld(Vector3 r, Vector3 boat, double h) { float ch = (float)System.Math.Cos(h), sh = (float)System.Math.Sin(h); return new Vector3(boat.x + r.x * ch + r.z * sh, r.y, boat.z - r.x * sh + r.z * ch); }
        static Vector3 WorldToRel(Vector3 w, Vector3 boat, double h) { float ch = (float)System.Math.Cos(h), sh = (float)System.Math.Sin(h); float dx = w.x - boat.x, dz = w.z - boat.z; return new Vector3(dx * ch - dz * sh, w.y, dx * sh + dz * ch); }

        static void Decompose(Vector3 off, out double az, out double el, out double lr)
        {
            double len = System.Math.Max(off.magnitude, 0.05);
            az = System.Math.Atan2(off.z, off.x); el = System.Math.Asin(Clamp(off.y / len, -1, 1)); lr = System.Math.Log(len);
        }
        Vector3 OffGet() { double len = System.Math.Exp(_lr), hz = len * System.Math.Cos(_el); return new Vector3((float)(hz * System.Math.Cos(_az)), (float)(len * System.Math.Sin(_el)), (float)(hz * System.Math.Sin(_az))); }

        // a boat-local web point -> web world, through the rendered (interpolated) boat pose
        Vector3 BoatToWeb(Vector3 local, Vector3 posU, Quaternion rotU) => ToWeb(posU + rotU * new Vector3(local.x, local.y, -local.z));
        static Vector3 ToWeb(Vector3 u) => new Vector3(u.x, u.y, -u.z);
        static Vector3 ToUnity(Vector3 w) => new Vector3(w.x, w.y, -w.z);

        // cameras.js windSide: the web's true wind blows toward -z
        static double WindSide(double h, double side)
        {
            double s = -(0 * System.Math.Sin(h) + -1 * System.Math.Cos(h));
            return Clamp(1.15 * s, -1, 1);
        }

        double FovTarget(Cfg c)
        {
            if (c.hfov > 0)
            {
                double a = Clamp(cam.aspect, 0.3, 4);
                return Clamp(2 * System.Math.Atan(System.Math.Tan(c.hfov * D2R / 2) / a) / D2R, 50, 100);
            }
            return c.fov + c.speedFov * _speedK;
        }

        void SetPreset(Preset p, double dur = DefaultGlide)
        {
            if (_intro && p != Preset.Intro) _intro = false;   // any camera choice stops the intro
            var from = _active;
            bool wasLive = from == Preset.Orbit && _orbitLive;
            if (from == Preset.Orbit && _orbitLive && _haveLastBoat) RememberOrbit(_lastBoat, _lastH);
            _orbitLive = false;
            _prevMinY = CFG[(int)from].minY;
            _active = p; _transitionT = 0;
            _glideOmega = 6 / dur; _glideTime = dur * 1.35;
            if (wasLive && _init && _haveLastBoat)
            {   // the user moved the camera in orbit: restart the springs at rest from where it is
                _tgtX = WorldToRel(_curTarget, _lastBoat, _hS); _tgtV = Vector3.zero;
                Decompose(WorldToRel(_camWeb, _lastBoat, _hS) - _tgtX, out _az, out _el, out _lr); _vaz = _vel = _vlr = 0;
            }
        }

        void RememberOrbit(Vector3 boat, double h)
        {
            float ch = (float)System.Math.Cos(h), sh = (float)System.Math.Sin(h);
            float tdx = _orbitTarget.x - boat.x, tdz = _orbitTarget.z - boat.z;
            _orbitTgtOff = new Vector3(tdx * ch - tdz * sh, _orbitTarget.y - boat.y, tdx * sh + tdz * ch);
            float cdx = _camWeb.x - _orbitTarget.x, cdz = _camWeb.z - _orbitTarget.z;
            _orbitCamOff = new Vector3(cdx * ch - cdz * sh, _camWeb.y - _orbitTarget.y, cdx * sh + cdz * ch);
        }

        double WaterAt(Vector3 w, double t)
        {
            var wm = runner != null ? runner.Waves : null;
            return wm != null ? wm.HeightAt(w.x, w.z, t) : 0;
        }

        void LateUpdate()
        {
            if (runner == null || runner.Sim == null || _o == null || cam == null) return;
            if (preset != _active) SetPreset(preset);
            double dt = Clamp(Time.deltaTime, 0, 0.1);
            _clock += dt; _transitionT += dt;
            var o = _o;
            runner.GetInterpolatedPose(out var posU, out var rotU);
            var boat = ToWeb(posU);
            double ride = o.Ride, h = o.Heading, t = o.T;
            double side = o.CrewSide != 0 ? System.Math.Sign(o.CrewSide) : 1;
            var cfg = CFG[(int)_active];
            _speedK = Clamp((o.U - 3) / 7, 0, 1);

            if (!_init)
            {
                _hS = h; _hV = 0; _sideS = side; _sideV = 0; _windS = WindSide(h, side); _windV = 0;
                _fovS = manageFov ? FovTarget(cfg) : cam.fieldOfView; _fovV = 0;
            }
            else
            {
                CritStep(ref _hS, ref _hV, _hS + WrapPi(h - _hS), cfg.hOmega, dt); _hS = WrapPi(_hS);
                CritStep(ref _sideS, ref _sideV, side, 1.8, dt);
                CritStep(ref _windS, ref _windV, WindSide(h, side), 3.0, dt);
            }

            if (_active == Preset.Orbit && _orbitLive)
            {
                OrbitLive(boat, cfg, t, dt);
                _lastBoat = boat; _haveLastBoat = true; _lastH = h; _init = true;
                Apply(cfg, dt);
                return;
            }

            if (_active == Preset.Intro && _intro) StepIntro(o, dt);
            if (_active != preset) SetPreset(preset, preset == Preset.Follow && !_intro ? ToFollow : DefaultGlide);
            cfg = CFG[(int)_active];
            Vector3 desPos, desTgt; bool fpvExact = false;
            Desired(o, boat, posU, rotU, h, ride, out desPos, out desTgt, ref fpvExact);
            var relPos = WorldToRel(desPos, boat, _hS);
            var relTgt = WorldToRel(desTgt, boat, _hS);
            if (!_init)
            {
                _tgtX = relTgt; _tgtV = Vector3.zero;
                Decompose(relPos - relTgt, out _az, out _el, out _lr); _vaz = _vel = _vlr = 0;
            }
            else
            {
                double om = _transitionT < _glideTime ? _glideOmega : cfg.omega;
                for (int k = 0; k < 3; k++) { double x = _tgtX[k], v = _tgtV[k]; CritStep(ref x, ref v, relTgt[k], om, dt); _tgtX[k] = (float)x; _tgtV[k] = (float)v; }
                Decompose(relPos - relTgt, out var az, out var el, out var lr);
                CritStep(ref _az, ref _vaz, _az + WrapPi(az - _az), om, dt); _az = WrapPi(_az);
                CritStep(ref _el, ref _vel, el, om, dt); _el = Clamp(_el, -1.45, 1.45);
                CritStep(ref _lr, ref _vlr, lr, om, dt);
            }
            var pos = RelToWorld(OffGet() + _tgtX, boat, _hS);
            var tgt = RelToWorld(_tgtX, boat, _hS);

            double minY = (_prevMinY > cfg.minY && _transitionT < _glideTime ? _prevMinY : cfg.minY) + WaterAt(pos, t);
            if (pos.y < minY) pos.y = (float)minY;

            if (shake && _active != Preset.Orbit && _active != Preset.Fpv && _active != Preset.Intro)
            {
                double fl = Clamp(o.Flight, 0, 1);
                double amp = 0.035 * Clamp((o.U - 4.5) / 5, 0, 1) * (1 - fl) + (o.Ventilating[0] || o.Ventilating[1] ? 0.03 : 0);
                if (amp > 0)
                {
                    pos.x += (float)(amp * (System.Math.Sin(t * 13.1) * 0.6 + System.Math.Sin(t * 23.7 + 1.3) * 0.4));
                    pos.y += (float)(amp * (System.Math.Sin(t * 17.3 + 0.7) * 0.6 + System.Math.Sin(t * 29.9) * 0.4));
                    pos.z += (float)(amp * (System.Math.Sin(t * 11.7 + 2.1) * 0.6 + System.Math.Sin(t * 31.3 + 0.4) * 0.4));
                }
            }

            _camWeb = pos; _curTarget = tgt;
            var look = ToUnity(tgt) - ToUnity(pos);
            if (look.sqrMagnitude > 1e-8f)
            {
                var q = Quaternion.LookRotation(look, Vector3.up);
                if (!_init) _camRotU = q;
                else _camRotU = Quaternion.Slerp(_camRotU, q, 1 - Mathf.Exp(-(float)(_transitionT < _glideTime ? 9 : 16) * (float)dt));
            }
            if (_active == Preset.Orbit && !_orbitLive && _transitionT >= _glideTime) GoLive();
            _lastBoat = boat; _haveLastBoat = true; _lastH = h; _init = true;
            Apply(cfg, dt);
        }

        void Desired(SimOutput o, Vector3 boat, Vector3 posU, Quaternion rotU, double h, double ride, out Vector3 desPos, out Vector3 desTgt, ref bool fpvExact)
        {
            double flying = System.Math.Max(0, ride);
            switch (_active)
            {
                case Preset.Follow:
                {
                    FollowRel(ride, out var relCam, out var relTgt);
                    desPos = RelToWorld(relCam, boat, _hS); desTgt = RelToWorld(relTgt, boat, _hS);
                    return;
                }
                case Preset.Intro:
                    IntroPose(boat, ride, out desPos, out desTgt);
                    return;
                case Preset.Bow:
                {   // off the leeward bow quarter, looking back at the leeward main foil
                    double lee = -_sideS, R = 3.0, az = lee * 52 * D2R;
                    double lx = Foils.MAIN_FOIL_X + R * System.Math.Cos(az), lz = R * System.Math.Sin(az);
                    double camY = 0.32 + 0.75 * System.Math.Max(0, ride + 0.1);
                    desPos = YawLocal(lx, camY, lz, boat, h);
                    double aimY = (ride + FoilTipY) * 0.5 + 0.05;
                    desTgt = BoatToWeb(new Vector3((float)Foils.MAIN_FOIL_X, (float)(aimY - ride), (float)(lee * Foils.MOUNT_Z * 0.95)), posU, rotU);
                    return;
                }
                case Preset.Fpv:
                {   // cameras.js fallback: the windward crew station, looking ahead along the centreline
                    double cx = o.CrewX, cy = o.CrewY != 0 ? o.CrewY : 0.9;
                    double lz = _sideS * System.Math.Min(System.Math.Max(o.CrewLever, Foils.MOUNT_Z), 1.6);
                    desPos = BoatToWeb(new Vector3((float)cx, (float)(cy + 0.75), (float)lz), posU, rotU);
                    desTgt = BoatToWeb(new Vector3((float)(cx + 12), (float)(cy + 0.2), (float)(lz * 0.3)), posU, rotU);
                    return;
                }
                default:
                {   // orbit glide-in: the remembered view, or the leeward front quarter
                    if (_orbitTgtOff == null) _orbitTgtOff = new Vector3(0, 0.9f, 0);
                    if (_orbitCamOff == null) _orbitCamOff = new Vector3(6.0f, (float)(2.6 + flying * 0.3), (float)(-_sideS * 6.5));
                    var tx = _orbitTgtOff.Value; var cx = _orbitCamOff.Value;
                    desTgt = YawLocal(tx.x, 0, tx.z, boat, h); desTgt.y = boat.y + tx.y;
                    desPos = YawLocal(tx.x + cx.x, 0, tx.z + cx.z, boat, h); desPos.y = desTgt.y + cx.y;
                    return;
                }
            }
        }

        // cameras.js followRel: close chase off the windward quarter; backs off on a narrow screen to keep fitW in frame
        void FollowRel(double ride, out Vector3 relCam, out Vector3 relTgt)
        {
            double flying = System.Math.Max(0, ride);
            double tanH = System.Math.Tan(Clamp(_fovS, 20, 100) * D2R / 2) * Clamp(cam.aspect, 0.3, 4);
            double d = System.Math.Max(FDist, FFitW / (2 * tanH * FFitFrac));
            double az = Clamp(_windS, -1, 1) * FAz * D2R;
            relCam = new Vector3((float)(-d * System.Math.Cos(az)), (float)(FCamY + flying * FFlyY), (float)(d * System.Math.Sin(az)));
            relTgt = new Vector3((float)FTgtAhead, (float)(FTgtY + flying), (float)(-_sideS * FTgtLee));
        }

        static Vector3 YawLocal(double lx, double y, double lz, Vector3 boat, double h)
        {
            double ch = System.Math.Cos(h), sh = System.Math.Sin(h);
            return new Vector3((float)(boat.x + lx * ch + lz * sh), (float)y, (float)(boat.z - lx * sh + lz * ch));
        }

        // OrbitControls stand-in: spherical offset about the target, damped (dampingFactor 0.08), distance 2.5–90,
        // polar angle ≤ 0.52 π, carried with the boat
        void GoLive()
        {
            _orbitLive = true; _orbitTarget = _curTarget;
            var off = ToUnity(_camWeb) - ToUnity(_orbitTarget);
            _oDist = off.magnitude; _oAz = System.Math.Atan2(off.x, off.z); _oEl = System.Math.Asin(Clamp(off.y / System.Math.Max(_oDist, 1e-3), -1, 1));
            _oVaz = _oVel = 0;
        }

        void OrbitLive(Vector3 boat, Cfg cfg, double t, double dt)
        {
            if (_haveLastBoat) { var d = boat - _lastBoat; _orbitTarget += d; }
            if (FoilLabInput.Dragging) { var md = FoilLabInput.MouseDelta; _oVaz += md.x * 0.005; _oVel -= md.y * 0.005; }
            _oDist = Clamp(_oDist * System.Math.Exp(-FoilLabInput.Scroll * 0.1), 2.5, 90);
            _oAz += _oVaz; _oEl = Clamp(_oEl + _oVel, -System.Math.PI * 0.02, System.Math.PI * 0.5 - 0.01);   // maxPolarAngle 0.52 π
            _oVaz *= 1 - 0.08 * 60 * dt; _oVel *= 1 - 0.08 * 60 * dt;
            var tU = ToUnity(_orbitTarget);
            var off = new Vector3((float)(System.Math.Cos(_oEl) * System.Math.Sin(_oAz)), (float)System.Math.Sin(_oEl), (float)(System.Math.Cos(_oEl) * System.Math.Cos(_oAz))) * (float)_oDist;
            var pU = tU + off;
            var pW = ToWeb(pU);
            double minY = cfg.minY + WaterAt(pW, t);
            if (pW.y < minY) { pW.y = (float)minY; pU = ToUnity(pW); }
            _camWeb = pW; _curTarget = _orbitTarget;
            _camRotU = Quaternion.LookRotation(tU - pU, Vector3.up);
        }

        void Apply(Cfg cfg, double dt)
        {
            cam.transform.SetPositionAndRotation(ToUnity(_camWeb), _camRotU);
            if (!manageFov) return;
            double target = FovTarget(cfg);
            if (!_init) { _fovS = target; _fovV = 0; } else CritStep(ref _fovS, ref _fovV, target, 3.5, dt);
            cam.fieldOfView = (float)_fovS;
        }
    }
}
