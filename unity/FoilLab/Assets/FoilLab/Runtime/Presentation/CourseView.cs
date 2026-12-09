// CourseView.cs — app.js's course wiring for Unity: CourseAutopilot on the real terrain (TerrainView.Queries) with
// landmarks.js's points and obstacles (Data/Baked/course.json), stepped once per physics step after the step (as app.js
// courseStep inside sim.advance). Helm: Auto (the loop, from a fresh start or taking over where she is), Manual (the
// shore keeper, and the hand-back to Auto at the shore), G gybe now. Auto and ManualHelm share the runner's controls:
// the course commands the sim at once (as sim.setControls) and mirrors into the settings, so the runner re-applies the
// same values and ManualHelm picks up from them.
using System;
using System.Collections.Generic;
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    [Serializable] public sealed class CoursePoints { public CoursePoint nicBeach, resortTower, boardwalkStart, boardwalk; }
    [Serializable] public sealed class CourseJson { public CoursePoints points; public CoursePoint[] obstacles; public CourseConfig config; }

    public sealed class CourseView : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] TerrainView terrain;
        [SerializeField] ManualHelm helm;
        [Tooltip("Data/Baked/course.json (unity/tools/extract_course.mjs)")] [SerializeField] TextAsset courseJson;
        [Tooltip("Start on the autopilot loop, as the web build does on load")] [SerializeField] bool autoOnLoad = true;

        public CourseAutopilot Course { get; private set; }
        float _handBackUntil;

        sealed class SimAdapter : ICourseSim
        {
            readonly SimRunner _r;
            public SimAdapter(SimRunner r) { _r = r; }
            public SimState St => _r.Sim.St;
            public SimControls Ctl => _r.Sim.Ctl;
            public void SetControls(ControlPatch c) { _r.Sim.SetControls(c); c.ApplyTo(_r.Settings.controls); }
            public void SetTackSide(int side) => _r.Sim.SetTackSide(side);
            public void Reset(ResetOptions o)
            {
                if (o.Controls != null) o.Controls.ApplyTo(_r.Settings.controls);
                _r.Sim.Reset(o);
            }
        }

        public static CourseJson Parse(string json) => JsonUtility.FromJson<CourseJson>(json);

        public static Dictionary<string, CoursePoint> PointsOf(CourseJson j)
        {
            var d = new Dictionary<string, CoursePoint>();
            if (j.points == null) return d;
            if (j.points.nicBeach != null) d["nicBeach"] = j.points.nicBeach;
            if (j.points.resortTower != null) d["resortTower"] = j.points.resortTower;
            if (j.points.boardwalkStart != null) d["boardwalkStart"] = j.points.boardwalkStart;
            if (j.points.boardwalk != null) d["boardwalk"] = j.points.boardwalk;
            return d;
        }

        void Start()
        {
            if (FoilLabLaunch.Lake != "cda") { enabled = false; return; }   // app.js: no landmarks or course off CdA
            if (runner == null || runner.Sim == null || terrain == null || terrain.Queries == null || courseJson == null)
            { Debug.LogWarning("CourseView: needs the runner, a Terrain View with its DEMs and course.json"); enabled = false; return; }
            var j = Parse(courseJson.text);
            var q = terrain.Queries;
            Course = new CourseAutopilot(new SimAdapter(runner), q.DistanceToShore, q.IsWater, PointsOf(j), new List<CoursePoint>(j.obstacles ?? new CoursePoint[0]), j.config)
            {
                CanTakeOver = () => helm == null || helm.Manual,
                OnTakeover = () => { if (helm != null) helm.Manual = false; _handBackUntil = Time.time + (float)Course.Cfg.handBackLock; },
            };
            runner.Stepped += OnStep;
            if (autoOnLoad) { if (helm != null) helm.Manual = false; Course.Start(); }
        }

        void OnDestroy() { if (runner != null) runner.Stepped -= OnStep; }

        void OnStep(SimOutput o)
        {
            if (Course == null) return;
            // Manual taken back by the sailor (ManualHelm on): the autopilot lets go, the keeper runs
            if (helm != null && helm.Manual && Course.Enabled && Time.time > _handBackUntil) Course.Stop();
            Course.Update(1.0 / FoilSim.Hz, CourseOut.From(o));
        }

        void Update()
        {
            if (Course == null) return;
            if (FoilLabInput.Pressed(FoilLabInput.K.G)) Course.GybeNow();
            // Auto pressed (ManualHelm off) while the course is idle: take over where she is
            if (helm != null && !helm.Manual && !Course.Enabled && Course.GybeStage == null) Course.TakeOver(CourseOut.From(LastOut()));
        }

        SimOutput _last;
        SimOutput LastOut() => _last ?? new SimOutput();
        void OnEnable() { if (runner != null) runner.Stepped += Keep; }
        void OnDisable() { if (runner != null) runner.Stepped -= Keep; }
        void Keep(SimOutput o) => _last = o;
    }
}
