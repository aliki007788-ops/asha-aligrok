@echo off
chcp 65001 >nul
set "PYTHON_EXE=%LOCALAPPDATA%\Programs\Python\Python38\python.exe"
"%PYTHON_EXE%" -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health',timeout=3).read().decode())"
if errorlevel 1 (
  echo Server is NOT running. First run START_ASHA_WIN7.cmd and keep that window open.
) else (
  start http://127.0.0.1:8000/
  echo Browser opened.
)
pause
