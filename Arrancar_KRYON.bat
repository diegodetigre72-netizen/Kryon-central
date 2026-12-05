@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==================================================
echo   KRYON COMANDO CENTRAL v5 - INICIANDO SERVIDOR
echo ==================================================

if not exist "node_modules" (
  echo Instalando dependencias por primera vez...
  call npm install
)

start "" "http://localhost:3000/KRYON.html"
npm start
pause
