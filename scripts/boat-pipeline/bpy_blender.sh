#!/usr/bin/env bash
# Linux/cloud stand-in for "blender --background --factory-startup --python <script> -- <args>",
# using Blender as a Python module (pip install bpy) instead of a Blender install.
# Point BLENDER_PATH at this file. BPY_PYTHON = the python that has bpy (default: python3).
script=""; rest=()
while [ $# -gt 0 ]; do
  case "$1" in
    --python) script="$2"; shift 2 ;;
    --) rest=("$@"); break ;;
    *) shift ;;
  esac
done
[ -n "$script" ] || { echo "bpy_blender.sh: only --background --python <script> runs are supported (no GUI)" >&2; exit 2; }
# import bpy first: bmesh and mathutils only become importable after it.
exec "${BPY_PYTHON:-python3}" -c 'import sys, runpy, bpy; sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name="__main__")' "$script" "${rest[@]}"
