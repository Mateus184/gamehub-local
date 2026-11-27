'use strict';
const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const hostToken = qs.get('host') || '';
const key = qs.get('k') || '';
if (hostToken) history.replaceState(null, '', location.pathname);

let socket, myId = '', myName = '', ice = [];
const roster = new Map();
const peers = new Map();
const localMain = new MediaStream();
let localScreen = null, micTrack = null, camTrack = null, selfTile = null;

const ERR = {
  convite_invalido: 'Convite inválido ou expirado. Peça um link novo ao anfitrião.',
  nome_invalido: 'Digite um apelido.',
  sala_cheia: 'A sala está cheia.',
};

function toast(text) {
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500);
}
function joinError(text) {
  $('room').hidden = true; $('join').hidden = false;
  $('joinMsg').textContent = text; $('joinMsg').classList.add('err');
}

// ---------- entrada ----------
$('nick').value = localStorage.getItem('gh_nick') || '';
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  const n = $('nick').value.trim();
  if (!n) return;
  localStorage.setItem('gh_nick', n);
  connect(n);
};
if (hostToken) { $('join').hidden = true; connect(localStorage.getItem('gh_nick') || 'Anfitrião'); }
else if (!key) joinError('Abra o link de convite completo enviado pelo anfitrião.');

function connect(name) {
  myName = name;
  socket = io({ auth: { name, key, hostToken } });
  socket.on('connect_error', (e) => {
    if (ERR[e.message]) { socket.close(); joinError(ERR[e.message]); }
  });
  socket.on('disconnect', (reason) => {
    if (reason === 'io server disconnect') { closeAll(); joinError('Você foi removido da sala ou o convite foi renovado.'); }
  });
  socket.on('welcome', (d) => {
    closeAll();
    myId = d.id; ice = d.iceServers;
    roster.clear(); d.peers.forEach((p) => roster.set(p.id, p));
    roster.set(myId, { id: myId, name: myName, isHost: !!hostToken });
    $('log').textContent = ''; d.history.forEach(addMsg);
    $('join').hidden = true; $('room').hidden = false;
    $('bLeave').hidden = !!hostToken; $('hostPanel').hidden = !hostToken;
    d.peers.forEach((p) => ensurePeer(p.id));
    renderPeople(); updateButtons();
    if (hostToken) loadHostPanel();
  });
  socket.on('peer-joined', (p) => { roster.set(p.id, p); ensurePeer(p.id); renderPeople(); toast(`${p.name} entrou`); });
  socket.on('peer-left', (id) => { const p = roster.get(id); roster.delete(id); dropPeer(id); renderPeople(); if (p) toast(`${p.name} saiu`); });
  socket.on('chat', addMsg);
  socket.on('signal', onSignal);
}

// ---------- chat e lista ----------
function addMsg(m) {
  const log = $('log');
  const el = document.createElement('div');
  el.className = 'msg' + (m.from === myId ? ' mine' : '');
  const b = document.createElement('b'); b.textContent = m.name;
  const s = document.createElement('span'); s.textContent = m.text;
  const t = document.createElement('time');
  t.textContent = new Date(m.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  el.append(b, s, t); log.append(el); log.scrollTop = log.scrollHeight;
}
$('chatForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('msg').value.trim();
  if (v) socket.emit('chat', v);
  $('msg').value = '';
};
function renderPeople() {
  const ul = $('people'); ul.textContent = '';
  for (const p of roster.values()) {
    const li = document.createElement('li');
    const n = document.createElement('span');
    n.textContent = p.name + (p.id === myId ? ' (você)' : '') + (p.isHost ? ' · anfitrião' : '');
    li.append(n);
    if (hostToken && p.id !== myId) {
      const k = document.createElement('button'); k.textContent = 'Remover';
      k.onclick = () => socket.emit('kick', p.id); li.append(k);
    }
    ul.append(li);
  }
}

// ---------- conexões entre pessoas (WebRTC) ----------
const sig = (to, data) => socket.emit('signal', { to, data });

function ensurePeer(id) {
  let p = peers.get(id); if (p) return p;
  const pc = new RTCPeerConnection({ iceServers: ice });
  p = { id, pc, polite: myId < id, making: false, ignore: false, senders: new Map(), tiles: new Map(), meta: {} };
  peers.set(id, p);
  pc.onicecandidate = (e) => { if (e.candidate) sig(id, { candidate: e.candidate }); };
  pc.onnegotiationneeded = async () => {
    try { p.making = true; await pc.setLocalDescription(); sig(id, { description: pc.localDescription }); }
    catch (e) { console.error(e); } finally { p.making = false; }
  };
  pc.ontrack = (e) => { if (e.streams[0]) attachStream(p, e.streams[0]); };
  pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') tuneBitrate(p); };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') pc.restartIce(); };
  for (const t of localMain.getTracks()) p.senders.set(t.id, pc.addTrack(t, localMain));
  if (localScreen) for (const t of localScreen.getTracks()) p.senders.set(t.id, pc.addTrack(t, localScreen));
  sendMeta(id);
  return p;
}

async function onSignal({ from, data }) {
  const p = ensurePeer(from), pc = p.pc;
  try {
    if (data.description) {
      const collision = data.description.type === 'offer' && (p.making || pc.signalingState !== 'stable');
      p.ignore = !p.polite && collision;
      if (p.ignore) return;
      await pc.setRemoteDescription(data.description);
      if (data.description.type === 'offer') { await pc.setLocalDescription(); sig(from, { description: pc.localDescription }); }
    } else if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignore) console.warn(e); }
    } else if (data.meta) {
      p.meta = data.meta;
      for (const sid of [...p.tiles.keys()]) refreshTile(p, sid);
    }
  } catch (e) { console.error(e); }
}

function sendMeta(id) { sig(id, { meta: { screen: localScreen ? localScreen.id : null } }); }
function broadcastMeta() { for (const id of peers.keys()) sendMeta(id); }

function dropPeer(id) {
  const p = peers.get(id); if (!p) return;
  for (const sid of [...p.tiles.keys()]) removeTile(p, sid);
  p.pc.close(); peers.delete(id);
}
function closeAll() { for (const id of [...peers.keys()]) dropPeer(id); }

// ---------- vídeo na tela ----------
function attachStream(p, stream) {
  if (!p.tiles.has(stream.id)) {
    const el = document.createElement('div'); el.className = 'tile';
    const v = document.createElement('video'); v.autoplay = true; v.playsInline = true; v.srcObject = stream;
    const l = document.createElement('div'); l.className = 'label';
    el.append(v, l); el.ondblclick = () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen());
    $('grid').append(el);
    p.tiles.set(stream.id, { el, v, l, stream, wasScreen: false });
    v.play().catch(() => {});
  }
  stream.onaddtrack = stream.onremovetrack = () => refreshTile(p, stream.id);
  refreshTile(p, stream.id);
}
function refreshTile(p, sid) {
  const t = p.tiles.get(sid); if (!t) return;
  const isScreen = p.meta.screen === sid;
  const hasVideo = t.stream.getVideoTracks().some((x) => x.readyState === 'live');
  if (isScreen) t.wasScreen = true;
  if ((t.wasScreen && !isScreen) || (isScreen && !hasVideo)) return removeTile(p, sid);
  const name = (roster.get(p.id) || {}).name || '?';
  t.el.classList.toggle('screen', isScreen);
  t.el.classList.toggle('novideo', !hasVideo);
  t.el.dataset.initial = name.slice(0, 1).toUpperCase();
  t.l.textContent = isScreen ? `Tela de ${name}` : name;
}
function removeTile(p, sid) {
  const t = p.tiles.get(sid); if (!t) return;
  t.v.srcObject = null; t.el.remove(); p.tiles.delete(sid);
}
function refreshSelf() {
  if (camTrack && !selfTile) {
    const el = document.createElement('div'); el.className = 'tile';
    const v = document.createElement('video'); v.autoplay = true; v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([camTrack]);
    const l = document.createElement('div'); l.className = 'label'; l.textContent = 'Você';
    el.append(v, l); $('grid').prepend(el); selfTile = el;
  } else if (!camTrack && selfTile) { selfTile.remove(); selfTile = null; }
}

// ---------- mídia local ----------
function addToPeers(track, stream) { for (const p of peers.values()) p.senders.set(track.id, p.pc.addTrack(track, stream)); }
function removeFromPeers(track) {
  for (const p of peers.values()) {
    const s = p.senders.get(track.id);
    if (s) { try { p.pc.removeTrack(s); } catch {} p.senders.delete(track.id); }
  }
}
function tuneBitrate(p) {
  for (const s of p.senders.values()) {
    if (!s.track || s.track.kind !== 'video') continue;
    const params = s.getParameters();
    if (!params.encodings || !params.encodings.length) continue;
    const max = s.track === camTrack ? 1.5e6 : 5e6;
    if (params.encodings[0].maxBitrate === max) continue;
    params.encodings[0].maxBitrate = max;
    s.setParameters(params).catch(() => {});
  }
}

async function toggleMic() {
  try {
    if (!micTrack) {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      micTrack = s.getAudioTracks()[0]; localMain.addTrack(micTrack); addToPeers(micTrack, localMain);
    } else micTrack.enabled = !micTrack.enabled;
  } catch { toast('Não foi possível acessar o microfone.'); }
  updateButtons();
}
async function toggleCam() {
  try {
    if (camTrack) {
      removeFromPeers(camTrack); localMain.removeTrack(camTrack); camTrack.stop(); camTrack = null;
    } else {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      camTrack = s.getVideoTracks()[0]; localMain.addTrack(camTrack); addToPeers(camTrack, localMain);
    }
  } catch { toast('Não foi possível acessar a câmera.'); }
  refreshSelf(); updateButtons();
}
async function toggleScreen() {
  if (localScreen) return stopScreen();
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 }, width: { max: 1920 }, height: { max: 1080 } }, audio: true });
    localScreen = s;
    const v = s.getVideoTracks()[0]; v.contentHint = 'motion'; v.onended = stopScreen;
    broadcastMeta();
    for (const t of s.getTracks()) addToPeers(t, s);
  } catch (e) { if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Não foi possível compartilhar a tela.'); }
  updateButtons();
}
function stopScreen() {
  if (!localScreen) return;
  for (const t of localScreen.getTracks()) { removeFromPeers(t); t.stop(); }
  localScreen = null; broadcastMeta(); updateButtons();
}
function updateButtons() {
  const ok = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const tip = ok ? '' : 'Requer endereço https ou localhost';
  const micOn = !!(micTrack && micTrack.enabled);
  $('bMic').textContent = micOn ? 'Microfone ligado' : 'Microfone desligado';
  $('bMic').classList.toggle('on', micOn);
  $('bCam').textContent = camTrack ? 'Desligar câmera' : 'Ligar câmera';
  $('bCam').classList.toggle('on', !!camTrack);
  $('bScreen').textContent = localScreen ? 'Parar compartilhamento' : 'Compartilhar tela';
  $('bScreen').classList.toggle('live', !!localScreen);
  for (const id of ['bMic', 'bCam', 'bScreen']) { $(id).disabled = !ok; $(id).title = tip; }
  if (ok && !navigator.mediaDevices.getDisplayMedia) $('bScreen').disabled = true;
}
$('bMic').onclick = toggleMic; $('bCam').onclick = toggleCam; $('bScreen').onclick = toggleScreen;
$('bLeave').onclick = () => location.reload();

// ---------- painel do anfitrião ----------
async function hostApi(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'x-host-token': hostToken, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error('erro');
  return r.json();
}
async function loadHostPanel() {
  try {
    const info = await hostApi('/api/host-info');
    const base = info.publicUrl || info.lan[0] || location.origin;
    $('inviteLink').value = `${base}/?k=${info.inviteKey}`;
    $('pubUrl').value = info.publicUrl;
    $('lanHint').textContent = info.publicUrl ? '' : 'Link para a mesma rede Wi-Fi. Pela internet, use um endereço https (veja o README). Em http só dá para ver e ouvir, não transmitir.';
  } catch { toast('Falha ao carregar o convite.'); }
}
$('bCopy').onclick = () => navigator.clipboard.writeText($('inviteLink').value).then(() => toast('Link copiado'), () => $('inviteLink').select());
$('bPub').onclick = async () => { try { await hostApi('/api/host/public-url', { url: $('pubUrl').value }); toast('Endereço salvo'); loadHostPanel(); } catch { toast('Endereço inválido. Use http:// ou https://'); } };
$('bRegen').onclick = async () => {
  if (!confirm('Isso remove todos os convidados e invalida o link atual. Continuar?')) return;
  try { await hostApi('/api/host/regenerate-key', {}); loadHostPanel(); toast('Novo link gerado'); } catch { toast('Falha ao gerar o link.'); }
};
