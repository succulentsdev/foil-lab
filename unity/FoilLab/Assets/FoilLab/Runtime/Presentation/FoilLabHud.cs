// FoilLabHud.cs — a minimal heads-up readout and the web build's helm keys, until the UI Toolkit panels (ui.js / menu.js)
// are ported: speed, true wind angle, ride height, heel, lift, flight, the helm state line app.js shows in Manual
// (manualStatus), and the camera preset. Keys: M Manual / autopilot (built-in helmsman), 1 / 2 / 3 Full / Sport / Sim
// assists, C next camera (CameraRig), H hide.
using FoilLab.Sim;
using UnityEngine;

namespace FoilLab
{
    public sealed class FoilLabHud : MonoBehaviour
    {
        [SerializeField] SimRunner runner;
        [SerializeField] ManualHelm helm;
        [SerializeField] CameraRig rig;
        [SerializeField] CourseView course;
        [SerializeField] bool visible = true;
        SimOutput _o;
        GUIStyle _style;

        void OnEnable() { if (runner != null) runner.Stepped += OnStep; }
        void OnDisable() { if (runner != null) runner.Stepped -= OnStep; }
        void OnStep(SimOutput o) => _o = o;

        void Update()
        {
            if (FoilLabInput.Pressed(FoilLabInput.K.M) && helm != null && !FoilLabMenu.Present) helm.Manual = !helm.Manual;   // with the menu, M opens it (menu.js)
#if FOILLAB_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
            var kb = UnityEngine.InputSystem.Keyboard.current;
            if (kb != null && helm != null)
            {
                if (kb.digit1Key.wasPressedThisFrame) helm.Level = ManualHelm.Assist.Full;
                if (kb.digit2Key.wasPressedThisFrame) helm.Level = ManualHelm.Assist.Sport;
                if (kb.digit3Key.wasPressedThisFrame) helm.Level = ManualHelm.Assist.Sim;
            }
            if (kb != null && kb.hKey.wasPressedThisFrame) visible = !visible;
#else
            if (helm != null)
            {
                if (Input.GetKeyDown(KeyCode.Alpha1)) helm.Level = ManualHelm.Assist.Full;
                if (Input.GetKeyDown(KeyCode.Alpha2)) helm.Level = ManualHelm.Assist.Sport;
                if (Input.GetKeyDown(KeyCode.Alpha3)) helm.Level = ManualHelm.Assist.Sim;
            }
            if (Input.GetKeyDown(KeyCode.H)) visible = !visible;
#endif
        }

        void OnGUI()
        {
            if (!visible || _o == null || runner == null || runner.Settings == null) return;
            if (_style == null) _style = new GUIStyle(GUI.skin.label) { fontSize = 16, richText = true };
            var o = _o; var c = runner.Settings.controls;
            double heel = -o.Roll * o.CrewSide * SimMath.R2D;
            string helmLine;
            if (helm != null && helm.Manual)
            {
                string lvl = helm.Level == ManualHelm.Assist.Full ? "Full" : helm.Level == ManualHelm.Assist.Sim ? "Sim" : "Sport";
                string pw = helm.Level == ManualHelm.Assist.Full ? $"Power {Mathf.RoundToInt(helm.Power * 100)} % · W/S power" : $"Main {Mathf.RoundToInt((float)c.MainSheet)} % · W/S sheets";
                string steer = c.Helm == HelmMode.Rudder ? $"tiller {Mathf.RoundToInt((float)o.RudderDeg)}° · A/D steer · Q/E trim" : "A/D steer";
                helmLine = $"{lvl} · {pw}{(helm.Level == ManualHelm.Assist.Sim ? " · R/V crew · Z/X rake" : " · auto-weight")} · {steer}";
            }
            else
            {
                var ca = course != null ? course.Course : null;
                helmLine = ca != null && ca.Enabled ? $"Autopilot · {ca.Phase}{(ca.GybeStage != null ? " (" + ca.GybeStage + ")" : "")} · TWA {Mathf.RoundToInt((float)c.Twa)}° · M for Manual · G gybe"
                    : $"Autopilot · holding TWA {Mathf.RoundToInt((float)c.Twa)}° · M for Manual";
            }
            if (helm != null && helm.Manual && course != null && course.Course != null && course.Course.KeeperMode != null) helmLine += $" · shore keeper: {course.Course.KeeperMode}";
            string text = $"<b>{o.SpeedKt:0.0} kt</b>   TWA {o.TwaTrue:0}°   ride {o.Ride:0.00} m   heel {heel:0}°   lift {o.LiftPct:0} %   flight {o.Flight * 100:0} %\n"
                + $"{helmLine}\nCamera: {(rig != null ? rig.Current.ToString() : "-")} (C)   Assists 1 / 2 / 3   H hide";
            GUI.Label(new Rect(16, 12, Screen.width - 32, 90), text, _style);
        }
    }
}
