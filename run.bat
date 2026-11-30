@echo off
chcp 65001 >nul
title SolLaunch
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js。请先安装 Node.js LTS：https://nodejs.org/
  pause
  exit /b 1
)
if not exist node_modules (
  echo 正在安装依赖，首次运行需要几分钟...
  call npm install
  if errorlevel 1 (echo 依赖安装失败，请检查网络后重试。& pause & exit /b 1)
)
echo 正在启动 SolLaunch...
start "" http://127.0.0.1:5173
call npm run dev
pause
