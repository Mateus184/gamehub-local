# GameHub Local

Sala privada para chat, voz, camera e compartilhamento de tela. Sem contas: quem entra informa so um apelido.
Tudo roda no seu PC (app Electron + servidor Node). Audio e video vao direto entre os navegadores (WebRTC); o servidor so faz o chat e a sinalizacao.

## Usar
1. Instale o Node.js LTS (https://nodejs.org/).
2. Rode `INICIAR-WINDOWS.bat` (instala as dependencias na primeira vez e abre o app).
3. No painel "Convite", copie o link e envie aos amigos. Eles abrem no navegador, digitam um apelido e entram.

O link contem uma chave secreta: quem tem o link entra. Use "Gerar novo link" para invalidar o anterior e remover todos.

## Gerar o executavel
Rode `BUILD-WINDOWS.bat`: o instalador aparece em `dist\`. Para um .exe unico sem instalacao: `npm run build:portable`.
Se der erro de "symbolic link", ative o Modo Desenvolvedor do Windows ou rode como administrador.

## Amigos fora da sua rede
Microfone, camera e tela so funcionam em enderecos **https** (ou localhost). Em http (rede local) o convidado so ve e ouve.
O jeito mais simples, sem abrir portas nem dominio:
1. Abra o app. 2. Rode `COMPARTILHAR-INTERNET.bat` (usa o cloudflared). 3. Copie o endereco `https://....trycloudflare.com` e cole em "Endereco https publico" no painel. O link de convite passa a usar ele.
O endereco muda a cada vez que o tunel e iniciado. Se algum amigo nao conseguir conectar o video, configure um servidor TURN no `.env` (veja `.env.example`).

## Limites
- Cada pessoa envia seu video para todas as outras (malha). Funciona bem para ate umas 4 a 6 pessoas; compartilhar tela em 1080p usa ~3 a 5 Mbps de upload por espectador.
- Historico do chat fica so na memoria (ultimas 200 mensagens) e some ao fechar o app.
- Nao ha criptografia alem do HTTPS do tunel; nao exponha o app sem HTTPS.
