@echo off
rem VERANTH bot start template (Windows).
rem Double-click this file, or run it from a terminal.
rem It walks into the project folder (one level up from bot\) and starts
rem the bot. Shadow only: suggestion cards, never moderation.
rem Stop with Ctrl+C or by closing the window.
cd /d "%~dp0.."
node bot\index.js
if errorlevel 1 (
  echo.
  echo Bot stopped with an error. Open launch.html in the project folder
  echo and check the error table ^(missing Node, wrong folder, bad key,
  echo or the SERVER MEMBERS INTENT switch^).
  pause
)
