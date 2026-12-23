@echo off
setlocal

echo ==================================================
echo   ContextRead - Windows Desktop .exe Packager
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install Node.js 22 LTS from https://nodejs.org
  pause
  exit /b 1
)

echo [1/4] Checking Node.js version...
node -v

echo.
echo [2/4] Installing root project dependencies...
pushd "%~dp0.."
call npm install
if errorlevel 1 (
  echo [ERROR] Root npm install failed. Check your internet connection.
  popd
  pause
  exit /b 1
)
popd

echo.
echo [3/4] Installing Electron packager dependencies...
pushd "%~dp0"
call npm install
if errorlevel 1 (
  echo [ERROR] Desktop npm install failed.
  popd
  pause
  exit /b 1
)

echo.
echo [4/4] Building Windows installer and portable .exe...
call npx --yes electron-builder --version >nul 2>nul
call node prepare.mjs
if errorlevel 1 (
  echo [ERROR] Failed to prepare runtime bundle.
  popd
  pause
  exit /b 1
)

call npx electron-builder --win -c.win.signAndEditExecutable=false
if errorlevel 1 (
  echo [ERROR] Windows packaging failed. Please check the error message above.
  popd
  pause
  exit /b 1
)

echo.
echo ==================================================
echo   SUCCESS! Built files are in desktop\release:
echo   - ContextRead Setup 1.0.0.exe
echo   - ContextRead-Portable-1.0.0.exe
echo ==================================================
if exist "%~dp0release" explorer "%~dp0release"
popd
pause
