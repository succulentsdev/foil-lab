@echo off
rem add-boat: boat name -> Blender-prepped Draco .glb in assets\models\boats\<slug>\ + manifest entry.
rem   add-boat "Laser Dinghy"
rem   add-boat "AC75" --mesh raw\ac75.glb --inspect
rem Options: add-boat --help.  Settings (API keys, BLENDER_PATH): .env (see .env.example).
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py scripts\boat-pipeline\add_boat.py %*
  exit /b %errorlevel%
)
python scripts\boat-pipeline\add_boat.py %*
exit /b %errorlevel%
