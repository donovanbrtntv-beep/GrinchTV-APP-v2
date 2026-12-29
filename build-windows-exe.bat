@echo off
title GrinchTV — Compilation EXE Portable Rust (Windows)
echo.
where cargo >nul 2>&1
if errorlevel 1 (
  echo Erreur : Rust / Cargo introuvable. Installez Rust via https://rustup.rs puis relancez.
  pause
  exit /b 1
)

echo [1/3] Installation des dependances front-end...
call npm install --legacy-peer-deps
if errorlevel 1 goto :error

echo [2/3] Build du front-end (dist)...
call npm run build
if errorlevel 1 goto :error

echo [3/3] Compilation du binaire natif Rust (GrinchTV-App.exe)...
cargo build --release --manifest-path rust-desktop\Cargo.toml
if errorlevel 1 goto :error

if not exist "release" mkdir "release"
copy /Y "rust-desktop\target\release\GrinchTV-App.exe" "release\GrinchTV-App.exe" >nul
if errorlevel 1 goto :error

echo.
echo Termine ! Votre .exe portable natif Rust se trouve dans : release\GrinchTV-App.exe
pause
exit /b 0

:error
echo.
echo Une erreur est survenue pendant la compilation. Verifiez Node.js 20+ et Rust (rustup.rs).
pause
exit /b 1
