@echo off
chcp 65001 >nul
node "%~dp0bin\cli.js" --interval 10 --log "%~dp0monitor.log"
pause
