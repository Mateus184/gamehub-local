'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const dataDir = process.env.GAMEHUB_DATA || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
require('dotenv').config({ path: path.join(dataDir, '.env') });
require('dotenv').config();

const cfgFile = path.join(dataDir, 'config.json');
const newKey = () => crypto.randomBytes(24).toString('base64url');
let config = { inviteKey: newKey(), publicUrl: process.env.PUBLIC_URL || '' };
try { config = { ...config, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch {}
const saveConfig = () => fs.writeFileSync(cfgFile, JSON.stringify(config, null, 2));
saveConfig();

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24);

function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) list.push({ urls: process.env.TURN_URL, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  return list;
}

function start(opts = {}) {
  const port = Number(opts.port || process.env.PORT || 3030);
  const host = process.env.HOST || '0.0.0.0';
  const maxPeers = Number(process.env.MAX_PEERS || 12);
  const hostToken = crypto.randomBytes(24).toString('base64url');
  const peers = new Map();
  const history = [];

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use(express.json({ limit: '4kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e5 });

  const hostOnly = (req, res, next) =>
    safeEqual(req.get('x-host-token') || '', hostToken) ? next() : res.status(403).json({ error: 'forbidden' });

  app.get('/api/host-info', hostOnly, (req, res) => {
    const lan = Object.values(os.networkInterfaces()).flat()
      .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${port}`);
    res.json({ inviteKey: config.inviteKey, publicUrl: config.publicUrl, lan });
  });
  app.post('/api/host/public-url', hostOnly, (req, res) => {
    const u = String((req.body || {}).url || '').trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return res.status(400).json({ error: 'url_invalida' });
    config.publicUrl = u; saveConfig(); res.json({ ok: true });
  });
  app.post('/api/host/regenerate-key', hostOnly, (req, res) => {
    config.inviteKey = newKey(); saveConfig();
    for (const [id, p] of peers) if (!p.isHost) io.sockets.sockets.get(id)?.disconnect(true);
    res.json({ inviteKey: config.inviteKey });
  });

  io.use((socket, next) => {
    const a = socket.handshake.auth || {};
    const name = cleanName(a.name);
    if (!name) return next(new Error('nome_invalido'));
    const isHost = !!a.hostToken && safeEqual(a.hostToken, hostToken);
    if (!isHost && !safeEqual(a.key || '', config.inviteKey)) return next(new Error('convite_invalido'));
    if (peers.size >= maxPeers) return next(new Error('sala_cheia'));
    socket.data = { name, isHost };
    next();
  });

  io.on('connection', (socket) => {
    const me = { id: socket.id, name: socket.data.name, isHost: socket.data.isHost };
    peers.set(me.id, me);
    socket.emit('welcome', { id: me.id, peers: [...peers.values()].filter((p) => p.id !== me.id), history, iceServers: iceServers() });
    socket.broadcast.emit('peer-joined', me);

    let sent = [];
    socket.on('chat', (text) => {
      const now = Date.now();
      sent = sent.filter((t) => now - t < 5000);
      if (typeof text !== 'string' || !text.trim() || sent.length >= 20) return;
      sent.push(now);
      const msg = { id: crypto.randomUUID(), from: me.id, name: me.name, text: text.slice(0, 2000), ts: now };
      history.push(msg); if (history.length > 200) history.shift();
      io.emit('chat', msg);
    });
    socket.on('signal', (m) => {
      if (m && peers.has(m.to)) io.to(m.to).emit('signal', { from: me.id, data: m.data });
    });
    socket.on('kick', (id) => {
      if (me.isHost && id !== me.id) io.sockets.sockets.get(id)?.disconnect(true);
    });
    socket.on('disconnect', () => { peers.delete(me.id); io.emit('peer-left', me.id); });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ port, hostToken, server }));
  });
}

if (require.main === module) {
  start().then(({ port, hostToken }) => {
    console.log(`GameHub Local em http://localhost:${port}`);
    console.log(`Abra como anfitriao: http://localhost:${port}/?host=${hostToken}`);
  }).catch((e) => { console.error('Falha ao iniciar:', e.message); process.exit(1); });
}
module.exports = { start };
