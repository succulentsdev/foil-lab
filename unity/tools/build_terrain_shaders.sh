#!/usr/bin/env bash
# build_terrain_shaders.sh — regenerate the Unity terrain ground HLSL and its uniform tables from the web build's
# terrain.js (patchMaterial's snippets, look tables resolved). Needs node (>= 20) and python3. Re-run whenever terrain.js,
# look.js or weedMask.js change.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
out="$(mktemp -d)"; gen="$repo/unity/FoilLab/Assets/FoilLab/Shaders/Generated"
mkdir -p "$gen"
( cd "$repo" && node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_terrain_glsl.mjs "$out" )
conv() { python3 "$here/glsl2hlsl.py" "$out/$1.glsl" "$gen/$2.hlsl" --prefix ter_fs --stage fragment --varyings "$out/$2.json" --source-note "terrain.js $1 (patchMaterial 'ground' snippets)"; }
conv TERRAIN_GROUND_FS TerrainGroundFS
conv TERRAIN_GROUND_FS_LITE TerrainGroundFSLite
conv TERRAIN_TREE_FS TerrainTreeFS
echo "build_terrain_shaders: wrote $gen/TerrainGroundFS*.hlsl and Runtime/Presentation/Generated/TerrainLookData.cs"
