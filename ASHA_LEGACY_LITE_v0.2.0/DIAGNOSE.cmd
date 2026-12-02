@echo off
chcp 65001 >nul
setlocal
set "PYTHON_EXE=%LOCALAPPDATA%\Programs\Python\Python38\python.exe"
set "PROJECT_DIR=%~dp0"
set "PROJECT_DIR=%PROJECT_DIR:~0,-1%"
echo === ASHA diagnose ===
echo Python path: %PYTHON_EXE%
if exist "%PYTHON_EXE%" (echo Python: FOUND) else (echo Python: MISSING)
if exist "%PROJECT_DIR%\asha_legacy_lite.py" (echo Backend: FOUND) else (echo Backend: MISSING)
if exist "%PROJECT_DIR%\frontend\index.html" (echo Frontend: FOUND) else (echo Frontend: MISSING)
echo.
echo Testing health endpoint...
"%PYTHON_EXE%" -c "import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3); print(r.read().decode('utf-8'))"
if errorlevel 1 (
  echo HEALTH FAILED - server is not running or not reachable.
) else (
  echo HEALTH OK
)
echo.
pause
