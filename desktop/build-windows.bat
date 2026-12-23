@echo off
chcp 65001 >nul
setlocal

echo ==================================================
echo   ContextRead 实景英语阅读 - Windows 一键打包工具
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先前往 https://nodejs.org 安装 Node.js 22 LTS 版本。
  pause
  exit /b 1
)

echo [1/4] 检查 Node.js 版本...
node -v

echo.
echo [2/4] 安装项目基础依赖...
pushd "%~dp0.."
call npm install
if errorlevel 1 (
  echo [错误] 项目依赖安装失败，请检查网络连接。
  popd
  pause
  exit /b 1
)
popd

echo.
echo [3/4] 安装 Electron 桌面打包依赖...
pushd "%~dp0"
call npm install
if errorlevel 1 (
  echo [错误] Electron 依赖安装失败。如在国内网络较慢，可先设置 ELECTRON_MIRROR 镜像后重试。
  popd
  pause
  exit /b 1
)

echo.
echo [4/4] 正在编译并打包 Windows .exe 安装包与便携版...
call npm run dist:win
if errorlevel 1 (
  echo [错误] Windows 打包失败，请查看上方报错信息。
  popd
  pause
  exit /b 1
)

echo.
echo ==================================================
echo   打包完成！安装包已输出到 desktop\release 目录：
echo   - ContextRead Setup 1.0.0.exe （标准安装版）
echo   - ContextRead-Portable-1.0.0.exe （免安装便携版）
echo ==================================================
explorer "%~dp0release"
popd
pause
