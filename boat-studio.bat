@echo off
rem Boat Studio: type a boat name, get a rigged Draco .glb + master.blend in assets\models\boats\<slug>\ (manifest updated).
rem Opens http://localhost:4175 (this computer only). Settings (HF_TOKEN, BLENDER_PATH): .env (see .env.example).
rem Optional extras: pip install gradio_client (free HF image-to-3D)   pip install rembg (better background removal)
cd /d "%~dp0"
set PY=python
where py >nul 2>nul && set PY=py
start "" http://localhost:4175
%PY% tools\boat-studio\server.py %*
pause
