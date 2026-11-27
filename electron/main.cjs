'use strict';
const { app, BrowserWindow, dialog, desktopCapturer, session, shell, Menu } = require('electron');

process.env.GAMEHUB_DATA = app.getPath('userData');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win;
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(async () => {
    let info;
    try {
      info = await require('../server/index.js').start();
    } catch (e) {
      dialog.showErrorBox('GameHub Local', `Não foi possível iniciar o servidor: ${e.message}\nA porta 3030 pode estar em uso por outro programa.`);
      return app.quit();
    }
    const origin = `http://localhost:${info.port}`;
    Menu.setApplicationMenu(null);

    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((wc, permission, cb, details) =>
      cb(['media', 'display-capture', 'fullscreen'].includes(permission) && String(details.requestingUrl).startsWith(origin)));

    ses.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const all = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        const sources = [...all.filter((s) => s.id.startsWith('screen')), ...all.filter((s) => s.id.startsWith('window'))].slice(0, 12);
        const { response, checkboxChecked } = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Compartilhar tela',
          message: 'O que você quer compartilhar?',
          buttons: [...sources.map((s) => s.name.slice(0, 60) || s.id), 'Cancelar'],
          cancelId: sources.length,
          checkboxLabel: 'Incluir áudio do sistema (use fones para evitar eco)',
        });
        if (response >= sources.length) return callback({});
        callback(checkboxChecked ? { video: sources[response], audio: 'loopback' } : { video: sources[response] });
      } catch { callback({}); }
    });

    win = new BrowserWindow({ width: 1280, height: 800, minWidth: 900, minHeight: 600, backgroundColor: '#14161f', title: 'GameHub Local' });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.loadURL(`${origin}/?host=${info.hostToken}`);
  });
}
