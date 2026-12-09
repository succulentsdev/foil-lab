// SimRunner.cs — owns the simulation for a scene: steps FoilSim and the shared WaveModel on Unity's fixed loop at 120 Hz,
// keeps the last two poses for render interpolation, and mirrors headline telemetry into the Inspector.
//
// Timing: FixedUpdate runs at Time.fixedDeltaTime = 1/120 s, and each call advances the sim by exactly 1/120 s (a double,
// not the float fixedDeltaTime), so a run is deterministic and matches the web build's fixed step. Time.maximumDeltaTime
// is set to 0.1 s, the same catch-up cap as physics.js advance() (min(dt, 0.1)).
using System;
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    [DefaultExecutionOrder(-100)]
    public sealed class SimRunner : MonoBehaviour
    {
        [SerializeField] FoilLabSimSettings settings;
        [Tooltip("Apply edits to the settings' controls while playing (Inspector tuning)")]
        [SerializeField] bool liveControls = true;
        [SerializeField] bool paused;

        [Header("Telemetry (read only)")]
        [SerializeField] float speedKt;
        [SerializeField] float rideM, heelDeg, pitchDeg, leewayDeg, twaTrueDeg, rudderDeg, windKt, flight, liftPct;
        [SerializeField] bool capsized;

        public FoilSim Sim { get; private set; }
        public WaveModel Waves { get; private set; }
        public TakeoffDemo Demo { get; private set; }
        public FoilLabSimSettings Settings => settings;
        public bool Paused { get => paused; set => paused = value; }

        /// <summary>Raised after the sim is (re)built: a new boat class means new geometry for the views.</summary>
        public event Action Rebuilt;
        /// <summary>Raised after every fixed step.</summary>
        public event Action<SimOutput> Stepped;

        const double H = 1.0 / FoilSim.Hz;
        Vector3 _prevPos, _currPos;
        Quaternion _prevRot = Quaternion.identity, _currRot = Quaternion.identity;
        SimControls _appliedControls;

        void Awake()
        {
            Time.fixedDeltaTime = 1f / FoilSim.Hz;
            Time.maximumDeltaTime = 0.1f;
            if (settings == null) settings = ScriptableObject.CreateInstance<FoilLabSimSettings>();
            Build();
        }

        /// <summary>Create the sim (and sea) for a boat class; null keeps the settings' class.</summary>
        public void Build(string boatClass = null)
        {
            var s = settings;
            if (s.waves)
            {
                Waves = new WaveModel(s.spectrum);
                Waves.SetMode(s.waveMode);
                Waves.SetAmpScale(s.waveAmplitude);
            }
            else Waves = null;
            Sim = new FoilSim(boatClass ?? s.boatClass, s.controls, Waves);
            Sim.Reset(new ResetOptions { Controls = ControlPatch.From(s.controls), U0 = s.startSpeed });
            _appliedControls = s.controls.Clone();
            Demo = null;
            if (s.takeoffDemo) { Demo = new TakeoffDemo(Sim); Demo.Start(); }
            SimToUnity.BoatPose(Sim.Out, out _currPos, out _currRot);
            _prevPos = _currPos; _prevRot = _currRot;
            Rebuilt?.Invoke();
        }

        /// <summary>Switch boat class (physics.setBoatClass + reset) keeping the current controls.</summary>
        public void SetBoatClass(string id)
        {
            settings.boatClass = id;
            Build(id);
        }

        /// <summary>runtime.js windBegin: set TWS / TWA for one step and return the undo. Null on the lakes.</summary>
        public Func<FoilSim, float, Action> WindBegin;

        void FixedUpdate()
        {
            if (Sim == null || paused) return;
            if (liveControls && !settings.controls.SameAs(_appliedControls))
            {
                var patch = ControlPatch.From(settings.controls);
                if (Sim.Ctl.Helm == HelmMode.Rudder) patch.Twa = null;   // on the tiller the sim writes the TWA it is sailing
                Sim.SetControls(patch);
                _appliedControls = settings.controls.Clone();
            }
            Waves?.Update(H, Sim.Ctl.Tws * SimMath.KT, -Math.PI / 2);
            var restore = WindBegin?.Invoke(Sim, H);   // a fantasy map bends the wind for this step (FantasyMapView.WindBegin); undone after
            var o = Sim.Step(H);
            restore?.Invoke();
            Demo?.Tick(o, H);
            _prevPos = _currPos; _prevRot = _currRot;
            SimToUnity.BoatPose(o, out _currPos, out _currRot);
            Mirror(o);
            Stepped?.Invoke(o);
        }

        /// <summary>Boat pose between the last two fixed steps, for smooth rendering at any frame rate.</summary>
        public void GetInterpolatedPose(out Vector3 position, out Quaternion rotation)
        {
            float a = paused ? 1f : Mathf.Clamp01((Time.time - Time.fixedTime) / Time.fixedDeltaTime);
            position = Vector3.LerpUnclamped(_prevPos, _currPos, a);
            rotation = Quaternion.SlerpUnclamped(_prevRot, _currRot, a);
        }

        void Mirror(SimOutput o)
        {
            speedKt = (float)o.SpeedKt; rideM = (float)o.Ride;
            heelDeg = (float)(-o.Roll * o.CrewSide * SimMath.R2D); pitchDeg = (float)(o.Pitch * SimMath.R2D);
            leewayDeg = (float)o.LeewayDeg; twaTrueDeg = (float)o.TwaTrue; rudderDeg = (float)o.RudderDeg;
            windKt = (float)o.WindKt; flight = (float)o.Flight; liftPct = (float)o.LiftPct; capsized = o.Capsized;
        }

        [ContextMenu("Reset boat")]
        /// <summary>ui.js "Takeoff demo → Play": demo.js on the current boat (its controls mirrored into the settings, as
        /// the web mirrors them into the UI). Its camera / stage / toast callbacks are for the caller to hook.</summary>
        public TakeoffDemo PlayDemo()
        {
            if (Sim == null) return null;
            Demo = new TakeoffDemo(Sim);
            Demo.OnControls = c => c.ApplyTo(settings.controls);
            Demo.Start();
            _appliedControls = settings.controls.Clone();
            return Demo;
        }
        public void StopDemo() { Demo?.Stop(); }

        public void ResetBoat() => Build(Sim != null ? Sim.Boat.Id : null);
    }
}
