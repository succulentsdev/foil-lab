#!/usr/bin/env bash
# build_fantasy_shaders.sh — regenerate the fantasy maps' HLSL (Shaders/Generated/Fantasy*.hlsl) and FantasyFeatures.cs from the web build's
# src/maps/fantasy/{core,materials}.js. Needs node (>= 20) and python3. Re-run whenever those change.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
out="$(mktemp -d)"; gen="$repo/unity/FoilLab/Assets/FoilLab/Shaders/Generated"
mkdir -p "$gen"
( cd "$repo" && node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_fantasy_glsl.mjs "$out" )
conv() { python3 "$here/glsl2hlsl.py" "$out/$1.glsl" "$gen/$2.hlsl" --prefix "$3" --stage fragment --source-note "src/maps/fantasy $1"; }
conv FA_FX_FS FantasyFxFS fa_fx
conv FA_SKY_FS FantasySkyFS fa_sky
conv FA_WATER_FS FantasyWaterFS fa_water
conv FA_PARTICLE_FS FantasyParticleFS fa_particle
conv FA_TRAIL_FS FantasyTrailFS fa_trail
echo "build_fantasy_shaders: wrote $gen/FantasyFxFS.hlsl, FantasySkyFS.hlsl and Runtime/Presentation/Generated/FantasyFeatures.cs"
