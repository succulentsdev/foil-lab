// FoilLabInput.cs — keyboard and mouse for the rig and the helm, through the Input System package when the project uses it
// (FOILLAB_INPUT_SYSTEM: the asmdef's version define for com.unity.inputsystem, plus ENABLE_INPUT_SYSTEM), else the legacy
// Input Manager. Keys are the web build's (app.js): W/A/S/D, Q/E, R/V, Z/X, G; M and Esc for the menu (menu.js).
using UnityEngine;
#if FOILLAB_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace FoilLab
{
    public static class FoilLabInput
    {
        public enum K { W, A, S, D, Q, E, R, V, Z, X, G, C, M, Esc }

#if FOILLAB_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
        static Key Map(K k) => k switch { K.W => Key.W, K.A => Key.A, K.S => Key.S, K.D => Key.D, K.Q => Key.Q, K.E => Key.E, K.R => Key.R, K.V => Key.V, K.Z => Key.Z, K.X => Key.X, K.G => Key.G, K.C => Key.C, K.Esc => Key.Escape, _ => Key.M };
        public static bool Held(K k) => Keyboard.current != null && Keyboard.current[Map(k)].isPressed;
        public static bool Pressed(K k) => Keyboard.current != null && Keyboard.current[Map(k)].wasPressedThisFrame;
        public static bool Dragging => Mouse.current != null && Mouse.current.leftButton.isPressed;
        public static Vector2 MouseDelta => Mouse.current != null ? Mouse.current.delta.ReadValue() * 0.1f : Vector2.zero;   // ≈ legacy axis units
        public static float Scroll => Mouse.current != null ? Mouse.current.scroll.ReadValue().y / 120f : 0f;
#else
        static KeyCode Map(K k) => k switch { K.W => KeyCode.W, K.A => KeyCode.A, K.S => KeyCode.S, K.D => KeyCode.D, K.Q => KeyCode.Q, K.E => KeyCode.E, K.R => KeyCode.R, K.V => KeyCode.V, K.Z => KeyCode.Z, K.X => KeyCode.X, K.G => KeyCode.G, K.C => KeyCode.C, K.Esc => KeyCode.Escape, _ => KeyCode.M };
        public static bool Held(K k) => Input.GetKey(Map(k));
        public static bool Pressed(K k) => Input.GetKeyDown(Map(k));
        public static bool Dragging => Input.GetMouseButton(0);
        public static Vector2 MouseDelta => new Vector2(Input.GetAxis("Mouse X"), Input.GetAxis("Mouse Y"));
        public static float Scroll => Input.mouseScrollDelta.y;
#endif
    }
}
