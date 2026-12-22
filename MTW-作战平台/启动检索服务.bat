@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [agent-server] 条令检索服务启动中...
node agent-server/server.js --port 8137
pause