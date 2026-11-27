@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js LTS em https://nodejs.org/ e rode de novo.& pause & exit /b 1)
if not exist node_modules (
  echo Instalando dependencias...
  call npm install
  if errorlevel 1 (echo Falha na instalacao.& pause & exit /b 1)
)
echo Iniciando GameHub Local...
call npm run desktop
