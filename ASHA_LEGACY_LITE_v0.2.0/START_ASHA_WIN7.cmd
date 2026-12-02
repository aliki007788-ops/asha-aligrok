@echo off
chcp 65001 >nul
setlocal
set "PYTHON_EXE=%LOCALAPPDATA%\Programs\Python\Python38\python.exe"
set "PROJECT_DIR=%~dp0"
if "%PROJECT_DIR:~-1%"=="\" set "PROJECT_DIR=%PROJECT_DIR:~0,-1%"
cd /d "%PROJECT_DIR%"

echo ASHA Legacy Lite v0.2.0
echo Folder: %PROJECT_DIR%
echo.

if not exist "%PYTHON_EXE%" (echo Python 3.8 missing & pause & exit /b 1)
set "BACKEND=%PROJECT_DIR%\asha_legacy_lite.py"
if not exist "%BACKEND%" set "BACKEND=%PROJECT_DIR%\BACKEND_asha_legacy_lite.py"
if not exist "%BACKEND%" (echo Backend missing & dir /b & pause & exit /b 1)
if not exist "%PROJECT_DIR%\frontend\index.html" (echo frontend missing & pause & exit /b 1)

echo Keep this window OPEN.
echo Browser: http://127.0.0.1:8000/
echo Optional remote engine: see REMOTE_ENGINE_FA.txt
echo.

start "" cmd /c "ping -n 4 127.0.0.1 >nul & start http://127.0.0.1:8000/"
"%PYTHON_EXE%" -u "%BACKEND%"
echo Server stopped.
pause
