#!/usr/bin/env bash
# build_shaders.sh — regenerate the Unity water / sky HLSL and look data from the web build's env.js.
# Run from anywhere; needs node (>= 20) and python3. Re-run whenever env.js / look.js / waterOptics.js change.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
out="$(mktemp -d)"; gen="$repo/unity/FoilLab/Assets/FoilLab/Shaders/Generated"; data="$repo/unity/FoilLab/Assets/FoilLab/Runtime/Presentation/Generated"
mkdir -p "$gen" "$data"
( cd "$repo" && node --import ./unity/tools/stub/register.mjs unity/tools/extract_env.mjs "$out" )
# the Firewatch layer (palette.js, fog.js, firewatchAtmosphere.js flattenWater) with three's real maths
( cd "$repo" && node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_fw.mjs "$out" )
drop=sunShadowR,wideShadowR,wUnpackDepth,sunShadow,wideShadow
conv() { python3 "$here/glsl2hlsl.py" "$out/glsl/$1.glsl" "$gen/$2.hlsl" --prefix "$3" --stage "$4" --drop "$drop" --cube uEnvMap --varyings "$out/$2.json" --source-note "env.js $1"; }
conv WATER_VS WaterVS water_vs vertex
conv WATER_FS_FW WaterFS water_fs fragment   # env.js water as firewatchAtmosphere.js patches it (uFwWater 0 = classic)
conv WATER_FS_LITE_FW WaterFSLite water_fs fragment
conv SKY_VS SkyVS sky_vs vertex
conv SKY_FS SkyFS sky_fs fragment
# atmosphere.js day dome (three's Sky, patched) and its environment-bake variant (Unity's skybox material)
conva() { python3 "$here/glsl2hlsl.py" "$out/glsl/$1.glsl" "$gen/$2.hlsl" --prefix "$3" --stage "$4" --varyings "$out/$2.json" --source-note "atmosphere.js + three r160 Sky.js $1"; }
conva ATM_SKY_VS AtmSkyVS atm_vs vertex
conva ATM_SKY_FS AtmSkyFS atm_fs fragment
conva ATM_BAKE_FS AtmBakeFS atm_fs fragment
# wakefield.js simulation pass (fragment only: WakeSim.shader draws a full-screen blit)
python3 "$here/glsl2hlsl.py" "$out/glsl/WAKE_SIM_FS.glsl" "$gen/WakeSimFS.hlsl" --prefix wake_fs --stage fragment --varyings "$out/WakeSimFS.json" --source-note "wakefield.js SIM_FS"
# wake.js foam trails (ribbon mesh) and fine foil spray (point sprites, drawn as quads)
convw() { python3 "$here/glsl2hlsl.py" "$out/glsl/$1.glsl" "$gen/$2.hlsl" --prefix "$3" --stage "$4" --varyings "$out/$2.json" --source-note "wake.js $1 (as env.js builds it)"; }
convw TRAIL_VS TrailVS trail_vs vertex
convw TRAIL_FS TrailFS trail_fs fragment
convw FINE_VS FineVS fine_vs vertex
convw FINE_FS FineFS fine_fs fragment
python3 "$here/gen_varyings.py" "$out/TrailVS.json" "$out/TrailFS.json" "$gen/TrailVaryings.hlsl" FL_TRAIL
python3 "$here/gen_varyings.py" "$out/FineVS.json" "$out/FineFS.json" "$gen/FineVaryings.hlsl" FL_FINE
python3 "$here/gen_varyings.py" "$out/AtmSkyVS.json" "$out/AtmSkyFS.json" "$gen/AtmSkyVaryings.hlsl" FL_ATM
python3 "$here/gen_varyings.py" "$out/WaterVS.json" "$out/WaterFS.json" "$gen/WaterVaryings.hlsl" FL_WATER
python3 "$here/gen_varyings.py" "$out/SkyVS.json" "$out/SkyFS.json" "$gen/SkyVaryings.hlsl" FL_SKY
python3 "$here/glsl2hlsl.py" "$out/glsl/FW_FOG.glsl" "$gen/FwFog.hlsl" --prefix fw_fog --stage fragment --source-note "fog.js FOG_GLSL (palette.js uniforms)"
# firewatchAtmosphere.js flattenTerrain (ground / tree) and unifyMaterial's shadow tint, clouds.js's fragment and cloud field
convf() { python3 "$here/glsl2hlsl.py" "$out/glsl/$1.glsl" "$gen/$2.hlsl" --prefix "$3" --stage fragment --varyings "$out/$2.json" --source-note "$4"; }
convf FW_FLAT_GROUND FwFlatGround fw_flat "firewatchAtmosphere.js flattenTerrain(mat, 'ground') + fog.js FOG_GLSL"
convf FW_FLAT_TREE FwFlatTree fw_flat "firewatchAtmosphere.js flattenTerrain(mat, 'tree') + fog.js FOG_GLSL"
convf FW_UNIFY FwUnify fw_unify "fog.js FOG_GLSL + firewatchAtmosphere.js unifyMaterial shadow tint"
convf FW_CLOUDS_FS FwCloudsFS fw_clouds_fs "clouds.js makeClouds fragment shader"
python3 "$here/gen_clouds.py" "$out/clouds.json" "$data/CloudData.cs" "$repo/unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden/Clouds.txt"
python3 "$here/gen_palette.py" "$out/palette.json" "$data/PaletteData.cs" "$repo/unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden/Palette.txt"
python3 "$here/gen_envdata.py" "$out/uniforms.json" "$out/atmosphere.json" "$data/EnvLookData.cs"
echo "build_shaders: wrote $gen and $data/EnvLookData.cs"
