@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [错误] 没有找到 Node.js。
  echo 请先安装：https://nodejs.org/  安装后重新双击本文件。
  echo.
  pause
  exit /b 1
)
echo 正在启动本地服务器，浏览器会自动打开 http://localhost:8000
echo 关闭本窗口即停止服务。
echo.
node "%~dp0serve.js" --open
echo.
echo 服务器已停止。
pause