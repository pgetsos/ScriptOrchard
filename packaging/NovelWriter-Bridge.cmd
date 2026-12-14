@echo off
setlocal
"%~dp0runtime\node.exe" "%~dp0app\packaging\launcher.mjs" %*
set "bridge_exit=%ERRORLEVEL%"
if not "%bridge_exit%"=="0" if "%~1"=="" pause
exit /b %bridge_exit%
