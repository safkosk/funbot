@echo off
title FunBot - Discord Casino Bot
cd /d "%~dp0"
echo Starting FunBot...
node discord-bot.js
echo.
echo Bot stopped. Press any key to close.
pause >nul
