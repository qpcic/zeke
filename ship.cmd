@echo off
rem Commit everything, push, open a PR into main and merge it. The work is done in ship.ps1.
rem Usage:  ship "what changed"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ship.ps1" %*
exit /b %errorlevel%
