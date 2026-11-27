@echo off
where cloudflared >nul 2>nul || (echo Instale o cloudflared com: winget install Cloudflare.cloudflared& echo Depois feche e abra este arquivo de novo.& pause & exit /b 1)
echo Abra o GameHub Local primeiro. Procure abaixo o endereco https://....trycloudflare.com
echo e cole no campo de endereco publico do painel de convite.
cloudflared tunnel --url http://localhost:3030
pause
