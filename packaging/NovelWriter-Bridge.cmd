@echo off
setlocal
if "%~1"=="" (
  start "" "%~dp0ScriptOrchard.exe"
  exit /b
)
"%~dp0runtime\node.exe" "%~dp0app\packaging\entry.mjs" %*
exit /b %ERRORLEVEL%
