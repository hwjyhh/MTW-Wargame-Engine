@echo off
chcp 65001 >nul
cd /d "%~dp0"
set SRC=%~dp0..\MTW-核心内核\js
if not exist "%SRC%\kernel\armor.js" (
  echo [错误] 找不到内核目录：%SRC%\kernel
  echo 请确认 MTW-核心内核 和本文件夹在同一层（都在桌面上）。
  pause
  exit /b 1
)
copy /y "%SRC%\kernel\*.js" "%~dp0js\kernel\" >nul
if not exist "%~dp0js\kernel\worker" mkdir "%~dp0js\kernel\worker"
copy /y "%SRC%\kernel\worker\*.js" "%~dp0js\kernel\worker\" >nul
copy /y "%SRC%\adapters\game.js" "%~dp0js\adapters\" >nul
echo.
echo 内核已同步到本目录的 js\kernel\、kernel\worker\ 与 js\adapters\game.js
echo 改内核后跑一次这个就行，不用手工复制。
echo.
pause