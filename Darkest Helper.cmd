@echo off
rem Double-click to open the Darkest Dungeon helper in your browser.
title Darkest Dungeon helper
cd /d "%~dp0"
node --env-file-if-exists=.env src/web.mjs --open
if errorlevel 1 pause
