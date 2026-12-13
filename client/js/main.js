// USER HUNTER — EXTREME · app state machine, menus, online session
import * as THREE from 'three';
import { AVATAR_COLORS, ACHIEVEMENTS, ITEMS, LEVELS, levelForXp, TAG_COOLDOWN_MS, EXTRACTION } from '/shared/constants.js';
import { inCamo, dist } from '/shared/city.js';
import { CityScene } from './city3d.js';
import { WeatherSystem } from './weather.js';
import { InputController, ChaseCamera, RemotePlayer, createAvatar, animateAvatar, moveEntity } from './player.js';
import { HUD, FootprintPool } from './hud.js';
import { GameAudio } from './audio.js';
import { Network } from './network.js';
import { OfflineGame, loadProfile, saveProfile, loadLeaderboard } from './offline.js';

window.__uhBooted = true;
clearTimeout(window.__uhBootTimer);
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) document.body.classList.add('touch');

const $ = id => document.getElementById(id);
const SETTINGS_KEY = 'uh_settings';
function loadSettings() {
  const dflt = { quality: matchMedia('(pointer: coarse)').matches ? 'low' : 'med', difficulty: 'normal', roundSeconds: 360, sensitivity: 1, muted: false, randomWeather: true };
  try { return { ...dflt, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return dflt; }
}
const settings = loadSettings();
const profile = loadProfile();
const audio = new GameAudio(); audio.setMuted(settings.muted);
const hud = new HUD();

/* ---------------- 3D world (created once, reused) ---------------- */
let cityScene, weather, input, chaseCam, footprints, offline;
try {
  cityScene = new CityScene($('game-container'), settings.quality);
  weather = new WeatherSystem(cityScene.scene, cityScene);
  weather.setQuality(settings.quality);
  weather.setTimeOfDay(0.62); weather.setWeather('clear');
  input = new InputController(cityScene.renderer.domElement);
  input.sensitivity = settings.sensitivity;
  chaseCam = new ChaseCamera(cityScene.camera);
  footprints = new FootprintPool(cityScene.scene);
  offline = new OfflineGame({
    cityScene, hud, audio, weather, input, chaseCam, footprints, profile, settings,
    onGameOver: showGameOver, onPauseRequest: openPause,
  });
} catch (err) {
  console.error(err);
  $('fatal-error').classList.remove('hidden');
  throw err;
}

/* ---------------- screens ---------------- */
let currentScreen = 'menu', gameActive = false, settingsReturn = 'menu', lastMode = null;
function showScreen(name) {
  currentScreen = name;
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + name));
  $('screens').classList.toggle('in-game', name === 'game');
  if (name !== 'game') startMenuOrbit(); else stopMenuOrbit();
}
function toast(message, isError = false) {
  const t = $('toast');
  t.textContent = message; t.className = isError ? 'error' : '';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 4200);
}

/* menu backdrop: slow orbit over the city */
let menuRaf = null, menuT = Math.random() * 100;
function startMenuOrbit() {
  if (menuRaf || gameActive) return;
  let last = performance.now();
  const frame = (t) => {
    menuRaf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - last) / 1000); last = t; menuT += dt;
    const a = menuT * 0.045;
    cityScene.camera.position.set(Math.sin(a) * 150, 52 + Math.sin(menuT * 0.11) * 10, Math.cos(a) * 150);
    cityScene.camera.lookAt(0, 4, 0);
    weather.update(dt * 0.35, { x: 0, z: 0 });
    cityScene.update(dt, { x: 0, z: 0 });
    cityScene.render();
  };
  menuRaf = requestAnimationFrame(frame);
}
function stopMenuOrbit() { if (menuRaf) cancelAnimationFrame(menuRaf); menuRaf = null; }

/* ---------------- profile UI ---------------- */
let draftColor = profile.color || AVATAR_COLORS[0];
function renderProfileStrip() {
  const name = profile.name || 'UNNAMED';
  $('profile-name-display').textContent = name;
  const lvl = levelForXp(profile.xp);
  $('profile-level-display').textContent = `Level ${lvl} · ${profile.xp} XP · ${profile.tags} tags · ${profile.escapes} escapes`;
  const cur = LEVELS[lvl - 1] || 0, next = LEVELS[lvl] || cur + 1000;
  $('xp-fill').style.width = `${Math.min(100, (profile.xp - cur) / Math.max(1, next - cur) * 100)}%`;
  const av = $('profile-avatar');
  av.style.background = profile.color; av.textContent = name.slice(0, 1).toUpperCase();
}
function renderSwatches() {
  const wrap = $('color-swatches'); wrap.innerHTML = '';
  for (const c of AVATAR_COLORS) {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === draftColor ? ' selected' : '');
    b.style.background = c; b.setAttribute('aria-label', 'Colour ' + c);
    b.onclick = () => { draftColor = c; audio.click(); renderSwatches(); renderPreview(); };
    wrap.appendChild(b);
  }
}
function renderPreview() {
  const name = $('profile-name-input').value.trim().toUpperCase() || 'GHOST';
  $('preview-name').textContent = name;
  const av = $('preview-avatar');
  av.style.background = draftColor; av.textContent = name.slice(0, 1);
}
function openProfile() {
  $('profile-name-input').value = profile.name || '';
  draftColor = profile.color || AVATAR_COLORS[0];
  renderSwatches(); renderPreview(); showScreen('profile');
  setTimeout(() => $('profile-name-input').focus(), 60);
}
$('profile-name-input').addEventListener('input', renderPreview);
$('btn-save-profile').onclick = () => {
  const name = $('profile-name-input').value.trim().toUpperCase().replace(/\s+/g, '-').slice(0, 16);
  if (name.length < 2) { toast('Pick a callsign of at least 2 characters.', true); audio.error(); return; }
  profile.name = name; profile.color = draftColor; saveProfile(profile);
  renderProfileStrip(); audio.ready(); showScreen('menu');
  net.register(profile);
};
$('btn-edit-profile').onclick = () => { audio.resume(); audio.click(); openProfile(); };

/* ---------------- settings UI ---------------- */
function fillSettings() {
  $('set-quality').value = settings.quality;
  $('set-difficulty').value = settings.difficulty;
  $('set-round').value = String(settings.roundSeconds);
  $('set-sensitivity').value = settings.sensitivity;
  $('sens-value').textContent = Number(settings.sensitivity).toFixed(1) + '×';
  $('set-muted').checked = settings.muted;
  $('set-weather-random').checked = settings.randomWeather;
}
$('set-sensitivity').addEventListener('input', e => { $('sens-value').textContent = Number(e.target.value).toFixed(1) + '×'; });
function applySettings() {
  settings.quality = $('set-quality').value;
  settings.difficulty = $('set-difficulty').value;
  settings.roundSeconds = Number($('set-round').value);
  settings.sensitivity = Number($('set-sensitivity').value);
  settings.muted = $('set-muted').checked;
  settings.randomWeather = $('set-weather-random').checked;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  cityScene.setQuality(settings.quality);
  weather.setQuality(settings.quality);
  input.sensitivity = settings.sensitivity;
  audio.setMuted(settings.muted);
  updateMuteBtn();
}
$('btn-save-settings').onclick = () => {
  applySettings(); audio.click(); toast('Settings saved.');
  if (settingsReturn === 'pause' && gameActive) { showScreen('game'); $('pause-overlay').classList.remove('hidden'); }
  else showScreen('menu');
};
$('btn-settings').onclick = () => { settingsReturn = 'menu'; fillSettings(); showScreen('settings'); };
function updateMuteBtn() { $('btn-mute-hud').textContent = settings.muted ? '✕' : '♪'; }
$('btn-mute-hud').onclick = () => {
  settings.muted = !settings.muted; audio.setMuted(settings.muted); updateMuteBtn();
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
};

/* ---------------- leaderboard / achievements / howto ---------------- */
let serverLeaderboard = null;
function renderLeaderboard() {
  const rows = serverLeaderboard?.length ? serverLeaderboard : loadLeaderboard();
  $('leaderboard-source').textContent = serverLeaderboard?.length
    ? 'Server leaderboard (online results).' : 'Local records on this device (offline + your online rounds).';
  const body = $('leaderboard-body'); body.innerHTML = '';
  if (!rows.length) body.innerHTML = '<tr><td colspan="6" class="muted">No rounds yet — play one!</td></tr>';
  rows.slice(0, 20).forEach((r, i) => {
    const tr = document.createElement('tr');
    if (r.name === profile.name) tr.className = 'me';
    tr.innerHTML = `<td>${i + 1}</td><td></td><td>${r.xp ?? 0}</td><td>${r.tags ?? 0}</td><td>${r.escapes ?? 0}</td><td>${r.rounds ?? '—'}</td>`;
    tr.children[1].textContent = r.name;
    body.appendChild(tr);
  });
}
function renderAchievements() {
  const ul = $('achievement-list'); ul.innerHTML = '';
  for (const a of ACHIEVEMENTS) {
    const unlocked = profile.achievements.includes(a.id);
    const li = document.createElement('li');
    li.className = unlocked ? 'unlocked' : '';
    li.innerHTML = `<span class="ach-icon">${unlocked ? '🏆' : '🔒'}</span><span><strong></strong><br><span class="muted small"></span></span>`;
    li.querySelector('strong').textContent = a.name;
    li.querySelector('.muted').textContent = a.desc + (unlocked ? ' — unlocked' : '');
    ul.appendChild(li);
  }
}
$('btn-leaderboard').onclick = () => { renderLeaderboard(); showScreen('leaderboard'); };
$('btn-achievements').onclick = () => { renderAchievements(); showScreen('achievements'); };
$('btn-howto').onclick = () => showScreen('howto');
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => {
  audio.click();
  if (b.closest('#screen-settings') && settingsReturn === 'pause' && gameActive) {
    showScreen('game'); $('pause-overlay').classList.remove('hidden'); return;
  }
  showScreen(b.dataset.back);
});

/* ---------------- game lifecycle ---------------- */
function beginGameUI() {
  gameActive = true;
  showScreen('game');
  input.setEnabled(true);
  audio.resume();
  $('pause-overlay').classList.add('hidden');
}
function endGameUI() {
  gameActive = false;
  input.setEnabled(false);
  hud.hide();
  $('pause-overlay').classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  renderProfileStrip();
}
function startOffline(mode) {
  if (!profile.name) { openProfile(); toast('Set your callsign first.'); return; }
  audio.resume(); audio.click();
  lastMode = 'offline-' + mode;
  beginGameUI();
  offline.start(mode);
}
$('mode-offline-runner').onclick = () => startOffline('runner');
$('mode-offline-hunter').onclick = () => startOffline('hunter');

function openPause() {
  if (!gameActive) return;
  $('pause-note').textContent = online.active
    ? 'Online match keeps running while this is open!'
    : 'Take a breath. The city waits.';
  $('pause-overlay').classList.remove('hidden');
  offline.setPaused(true);
  input.setEnabled(false);
  if (document.pointerLockElement) document.exitPointerLock();
}
function closePause() {
  $('pause-overlay').classList.add('hidden');
  offline.setPaused(false);
  if (gameActive) input.setEnabled(true);
}
$('btn-pause').onclick = () => { audio.click(); openPause(); };
$('btn-resume').onclick = () => { audio.click(); closePause(); };
$('btn-pause-settings').onclick = () => {
  settingsReturn = 'pause'; fillSettings();
  $('pause-overlay').classList.add('hidden');
  showScreen('settings');
};
$('btn-quit-match').onclick = () => {
  audio.click();
  offline.stop(); stopOnline();
  if (net.code) net.leaveRoom();
  endGameUI(); showScreen('menu');
};
document.querySelectorAll('.item-slot').forEach(b => b.onclick = () => {
  if (!gameActive) return;
  if (online.active) onlineUseItem(b.dataset.item);
  else input.actions.push(b.dataset.item);
});

function showGameOver(result) {
  endGameUI();
  $('gameover-title').textContent = result.title || (result.playerWon ? 'VICTORY' : 'DEFEAT');
  $('gameover-sub').textContent = result.sub || '';
  const pr = result.profileResult;
  $('gameover-xp').textContent = pr
    ? `+${pr.xpGain} XP · Level ${pr.level}${pr.leveledUp ? ' · LEVEL UP! 🎉' : ''}` : '';
  const ach = $('gameover-achievements'); ach.innerHTML = '';
  for (const a of pr?.unlocked || []) {
    const div = document.createElement('div');
    div.className = 'ach-unlock';
    div.textContent = `🏆 Achievement unlocked: ${a.name} — ${a.desc}`;
    ach.appendChild(div);
  }
  const body = $('gameover-results'); body.innerHTML = '';
  (result.results || []).forEach((r, i) => {
    const tr = document.createElement('tr');
    if (r.isLocal || r.id === net.youId || r.name === profile.name) tr.className = 'me';
    tr.innerHTML = `<td>${i + 1}</td><td></td><td>${r.role === 'hunter' ? '👁 Seeker' : '🙈 Hider'}</td><td></td><td>${r.xp ?? r.xpGained ?? 0}</td>`;
    tr.children[1].textContent = r.name;
    tr.children[3].textContent = r.outcome || r.state || '';
    body.appendChild(tr);
  });
  if (result.leaderboard?.length) serverLeaderboard = result.leaderboard;
  showScreen('gameover');
}
$('btn-gameover-menu').onclick = () => { audio.click(); showScreen('menu'); };
$('btn-play-again').onclick = () => {
  audio.click();
  if (lastMode?.startsWith('offline-')) startOffline(lastMode.slice(8));
  else if (net.code) { showScreen('lobby'); $('lobby-status').textContent = 'Back in lobby — ready up for the next hunt.'; }
  else showScreen('menu');
};

/* ---------------- online ---------------- */
const online = {
  active: false, entities: new Map(), // id -> {entity, remote}
  player: null, role: 'runner', endsAt: 0, phase: '', extractionOpen: false,
  extractionZones: cityScene.city.extractionZones, stamina: 1, tagReadyAt: 0,
  cooldowns: { decoy: 0, boost: 0, jammer: 0 }, hunterRevealUntil: 0,
  selectedItem: 'decoy', itemTapAt: -9, raf: null, last: 0, now: 0, detection: 0,
  roomPlayers: [], hideTimeLeft: 0, hidersLeft: 0, seekers: 1,
};
const net = new Network({
  onConnect: () => { $('online-status').textContent = 'Connected to server.'; if (profile.name) net.register(profile); },
  onDisconnect: () => { if (online.active) hud.feed('Connection lost — reconnecting…', 'danger'); },
  onError: (d) => { toast(d?.message || 'Server error', true); audio.error(); $('lobby-status').textContent = d?.message || ''; },
  onProfile: (d) => {
    if (!d) return;
    if (typeof d.xp === 'number') profile.xp = Math.max(profile.xp, d.xp);
    if (Array.isArray(d.achievements)) profile.achievements = [...new Set([...profile.achievements, ...d.achievements])];
    if (d.leaderboard?.length) serverLeaderboard = d.leaderboard;
    saveProfile(profile); renderProfileStrip();
  },
  onRoomJoined: (d) => {
    lastMode = 'online';
    $('lobby-code').textContent = d.code;
    $('lobby-status').textContent = 'Joined. Ready up when set.';
    if (!online.active) showScreen('lobby');
    audio.ready();
  },
  onRoomState: (d) => {
    online.roomPlayers = d.players || [];
    renderLobby(d);
    if (d.phase === 'lobby' && online.active) { /* round ended server-side */ }
  },
  onGameStarted: (d) => startOnline(d),
  onGameState: (d) => syncOnlineState(d),
  onGameEvent: (d) => handleOnlineEvent(d),
  onGameOver: (d) => {
    const winner = d.winner;
    const playerWon = winner === 'hunter'
      ? online.role === 'hunter'
      : online.originalRole === 'runner' && online.role === 'runner';
    const results = (d.results || []).map(r => ({
      ...r, isLocal: r.id === net.youId,
      outcome: r.outcome === 'win' ? 'Won — all caught'
        : r.outcome === 'lose' ? 'Hiders escaped'
        : r.outcome === 'captured' ? 'Caught → Seeker'
        : r.outcome === 'escaped' ? 'Escaped' : 'Survived',
    })).sort((a, b) => (b.xp || 0) - (a.xp || 0));
    const mine = results.find(r => r.isLocal);
    let profileResult = null;
    if (mine && typeof mine.xp === 'number') {
      // server is authoritative for XP total when it sends one
      const before = profile.xp;
      profile.xp += mine.xp; profile.rounds += 1;
      profile.tags += mine.tags || 0;
      if (mine.state === 'escaped') profile.escapes += 1;
      saveProfile(profile);
      profileResult = { xpGain: mine.xp, level: levelForXp(profile.xp), leveledUp: levelForXp(before) < levelForXp(profile.xp), unlocked: [] };
    }
    if (playerWon) audio.win(); else audio.lose();
    stopOnline();
    showGameOver({
      winner, playerWon, results, profileResult, leaderboard: d.leaderboard,
      title: playerWon ? 'VICTORY' : 'DEFEAT',
      sub: winner === 'hunter' ? 'The seekers caught every hider.' : 'The hiders outlasted the seekers.',
    });
  },
});

function renderLobby(state) {
  $('lobby-code').textContent = state.code || net.code || '····';
  const ul = $('lobby-players'); ul.innerHTML = '';
  for (const p of state.players || []) {
    const li = document.createElement('li');
    const isHost = p.id === state.hostId, isYou = p.id === net.youId;
    li.innerHTML = `<span class="player-dot"></span><span class="lobby-name"></span>
      ${isHost ? '<span class="badge host">HOST</span>' : ''}
      ${isYou ? '<span class="badge">YOU</span>' : ''}
      <span class="badge ${p.ready ? 'ready' : ''}">${p.ready ? 'READY' : 'WAITING'}</span>`;
    li.querySelector('.player-dot').style.background = p.color || '#b6f09c';
    li.querySelector('.lobby-name').textContent = p.name || 'Operative';
    ul.appendChild(li);
  }
  const me = (state.players || []).find(p => p.id === net.youId);
  $('btn-ready').textContent = me?.ready ? 'NOT READY' : 'READY';
  $('btn-ready').dataset.ready = me?.ready ? '1' : '';
  const iAmHost = state.hostId === net.youId;
  $('btn-start-game').classList.toggle('hidden', !iAmHost);
  const allReady = (state.players || []).length >= 2 && (state.players || []).every(p => p.ready);
  $('btn-start-game').disabled = !allReady;
  $('lobby-hint').textContent = (state.players || []).length < 2
    ? `Hide & seek needs 2–10 players — share the room code (${(state.players || []).length}/10).`
    : iAmHost ? (allReady ? `Everyone is ready (${state.players.length}/10). Start hide & seek!` : 'Waiting for everyone to ready up…')
      : 'The host starts when everyone is ready. One player is the seeker, everyone else hides.';
}
$('mode-online').onclick = () => {
  audio.resume(); audio.click();
  if (!profile.name) { openProfile(); toast('Set your callsign first.'); return; }
  $('online-panel').classList.toggle('hidden');
  net.connect();
};
$('btn-quick-match').onclick = () => { audio.click(); $('online-status').textContent = 'Finding a match…'; net.quickMatch(profile); };
$('btn-create-room').onclick = () => { audio.click(); net.createRoom(profile); };
$('btn-join-room').onclick = () => {
  const code = $('join-code').value.trim();
  if (code.length < 3) { toast('Enter the room code your friend shared.', true); return; }
  audio.click(); net.joinRoom(code, profile);
};
$('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join-room').click(); });
$('btn-ready').onclick = (e) => { audio.click(); net.setReady(!e.currentTarget.dataset.ready); };
$('btn-start-game').onclick = () => { audio.click(); net.startGame(); };
$('btn-leave-room').onclick = () => { audio.click(); net.leaveRoom(); showScreen('menu'); };
$('btn-copy-code').onclick = async () => {
  const code = $('lobby-code').textContent;
  try { await navigator.clipboard.writeText(code); toast(`Room code ${code} copied — share it!`); }
  catch { toast(`Room code: ${code}`); }
};

function onlineEntityFor(s) {
  let rec = online.entities.get(s.id);
  const roomP = online.roomPlayers.find(p => p.id === s.id);
  if (!rec) {
    const entity = {
      id: s.id, name: roomP?.name || (s.id === net.youId ? profile.name : 'OP'),
      color: roomP?.color || (s.id === net.youId ? profile.color : '#b6f09c'),
      role: s.role || 'runner', state: s.state || 'alive',
      x: s.x, z: s.z, yaw: s.yaw || 0, crouch: !!s.crouch, sprint: !!s.sprint,
      flashlight: !!s.flashlight, jammed: !!s.jammed, isLocal: s.id === net.youId, lockYaw: s.id === net.youId,
      printAcc: 0,
    };
    entity.mesh = createAvatar(entity, { isLocal: entity.isLocal });
    cityScene.scene.add(entity.mesh);
    rec = { entity, remote: entity.isLocal ? null : new RemotePlayer(entity) };
    online.entities.set(s.id, rec);
    if (entity.isLocal) online.player = entity;
  } else if (s.role && rec.entity.role !== s.role) {
    // rebuild avatar so hunter styling/label is right
    rec.entity.role = s.role;
    cityScene.scene.remove(rec.entity.mesh);
    rec.entity.mesh = createAvatar(rec.entity, { isLocal: rec.entity.isLocal });
    cityScene.scene.add(rec.entity.mesh);
  }
  return rec;
}
function startOnline(d) {
  stopOnline();
  online.active = true; online.role = d.youRole || 'runner';
  online.originalRole = online.role;
  online.phase = 'hiding'; online.hideTimeLeft = d.hideSeconds ?? 20;
  online.endsAt = d.endsAt || (Date.now() + 380000);
  online.extractionOpen = false; online.stamina = 1; online.now = 0; online._seekAnnounced = false;
  online.cooldowns = { decoy: 0, boost: 0, jammer: 0 };
  online.extractionZones = d.extractionZones?.length ? d.extractionZones : cityScene.city.extractionZones;
  cityScene.setExtractionZones(online.extractionZones);
  cityScene.setExtractionOpen(false);
  footprints.clear();
  if (d.weather) weather.setWeather(d.weather);
  if (typeof d.timeOfDay === 'number') weather.setTimeOfDay(d.timeOfDay);
  input.flashlight = false; input.crouchToggle = false;
  input.touch = { sprint: false, crouch: false, flashlight: false };
  beginGameUI();
  hud.setRole(online.role); hud.show();
  hud.banner(online.role === 'hunter' ? '👁 YOU ARE THE SEEKER' : '🙈 YOU ARE A HIDER', 2600);
  hud.feed(online.role === 'hunter'
    ? `Blinded for ${online.hideTimeLeft}s while hiders scatter…`
    : `Hide! You have ${online.hideTimeLeft}s — go anywhere in the open world.`, 'amber');
  online.last = performance.now();
  const frame = (t) => {
    if (!online.active) return;
    online.raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - online.last) / 1000); online.last = t;
    if (!$('pause-overlay').classList.contains('hidden')) { cityScene.render(); return; }
    updateOnline(dt);
    cityScene.update(dt, online.player || { x: 0, z: 0 });
    cityScene.render();
  };
  online.raf = requestAnimationFrame(frame);
}
function syncOnlineState(d) {
  if (!online.active) return;
  const prevRole = online.role;
  online.phase = d.phase || online.phase;
  if (typeof d.timeLeft === 'number') online.timeLeft = d.timeLeft;
  if (typeof d.hideTimeLeft === 'number') online.hideTimeLeft = d.hideTimeLeft;
  if (typeof d.hidersLeft === 'number') online.hidersLeft = d.hidersLeft;
  if (typeof d.seekers === 'number') online.seekers = d.seekers;
  if (typeof d.extractionOpen === 'boolean' && d.extractionOpen && !online.extractionOpen) {
    online.extractionOpen = true; cityScene.setExtractionOpen(true);
  }
  void prevRole;
  const seen = new Set();
  for (const s of d.players || []) {
    seen.add(s.id);
    const rec = onlineEntityFor(s);
    if (rec.entity.isLocal) {
      const wasHider = online.role === 'runner';
      Object.assign(rec.entity, { role: s.role, state: s.state, jammed: !!s.jammed });
      online.role = s.role || online.role;
      if (wasHider && online.role === 'hunter') {
        hud.setRole('hunter');
        hud.banner('👁 CAUGHT! NOW YOU SEEK', 3000);
      }
      // reconcile prediction with authoritative position
      const err = Math.hypot(s.x - rec.entity.x, s.z - rec.entity.z);
      if (err > 3.5) { rec.entity.x = s.x; rec.entity.z = s.z; }
      else if (err > 0.25) { rec.entity.x += (s.x - rec.entity.x) * 0.25; rec.entity.z += (s.z - rec.entity.z) * 0.25; }
    } else rec.remote.push(performance.now(), s);
  }
  for (const [id, rec] of online.entities) if (!seen.has(id)) {
    cityScene.scene.remove(rec.entity.mesh); online.entities.delete(id);
  }
  if (!online.extractionOpen && online.phase === 'playing' && online.timeLeft != null
      && online.timeLeft <= EXTRACTION.unlockAtSecondsLeft) {
    online.extractionOpen = true; cityScene.setExtractionOpen(true);
  }
}
function handleOnlineEvent(d) {
  if (!d?.type) return;
  const nameOf = id => online.entities.get(id)?.entity.name || online.roomPlayers.find(p => p.id === id)?.name || 'Operative';
  switch (d.type) {
    case 'tag': {
      audio.tag();
      if (typeof d.x === 'number') hud.ping(d.x, d.z, 'tag');
      const victim = d.targetId || d.victimId || d.playerId;
      hud.feed(`👁 ${nameOf(victim)} was caught and joined the seekers! ${d.hidersLeft ?? ''} hider(s) left.`, 'danger');
      if (victim === net.youId) {
        audio.tagged(); hud.banner('👁 CAUGHT! NOW YOU SEEK', 3000);
        $('damage-flash').style.opacity = 1;
        setTimeout(() => $('damage-flash').style.opacity = 0, 350);
      } else if ((d.byId || d.hunterId) === net.youId) { hud.banner('👁 CAUGHT ONE!', 1600); chaseCam.shake = 0.35; }
      break;
    }
    case 'escape': {
      const who = d.byId || d.playerId || d.id;
      hud.feed(`🟢 ${nameOf(who)} escaped!`);
      if (who === net.youId) { audio.escape(); hud.banner('🟢 YOU ESCAPED!', 3000); }
      break;
    }
    case 'sound':
    case 'decoy': {
      if (typeof d.x === 'number') {
        hud.ping(d.x, d.z, d.type === 'decoy' ? 'decoy' : 'sound');
        if (online.player) hud.soundCue(d.x - online.player.x, d.z - online.player.z, input.camYaw,
          d.type === 'decoy' ? 'DECOY NOISE' : 'FOOTSTEPS');
        if (d.type === 'sound') online.hunterRevealUntil = online.now + 1.6;
      }
      break;
    }
    case 'item': hud.feed(`${nameOf(d.byId || d.playerId || d.id)} used ${ITEMS[d.item]?.label || 'an item'}`); break;
    case 'hideStarted':
      hud.feed(`🙈 Hide phase — ${d.hideSeconds ?? 20}s to scatter!`, 'amber'); break;
    case 'seekStarted':
    case 'hunterReleased':
      if (online._seekAnnounced) break;
      online._seekAnnounced = true;
      audio.hunterReleased();
      hud.banner(online.role === 'hunter' ? '👁 SEEK! FIND THE HIDERS' : '⚠ SEEKER IS COMING', 2200);
      hud.feed('Hide phase over — the seeker is loose!', 'danger'); break;
    case 'extractionOpen':
      online.extractionOpen = true; cityScene.setExtractionOpen(true);
      audio.extractionOpen(); hud.banner('🟢 EXTRACTION OPEN', 2600); break;
    default: if (d.message) hud.feed(d.message);
  }
}
function onlineUseItem(item) {
  if (online.now < online.cooldowns[item]) { hud.feed(`${ITEMS[item].label} recharging…`, 'amber'); return; }
  online.cooldowns[item] = online.now + ITEMS[item].cooldownMs / 1000;
  net.useItem(item);
  if (item === 'boost') audio.item();
  if (item === 'jammer') audio.jammer();
  if (item === 'decoy') audio.decoy();
  hud.feed(`${ITEMS[item].label} used`);
}
function updateOnline(dt) {
  online.now += dt;
  const p = online.player;
  const timeLeft = online.timeLeft ?? Math.max(0, (online.endsAt - Date.now()) / 1000);
  let pSpeed = 0;
  if (p) {
    const inp = input.sample();
    for (const a of input.drainActions()) {
      if (a === 'pause') openPause();
      else if (a === 'tag') {
        if (online.role !== 'hunter') hud.feed('Only seekers can catch. Hide or reach extraction!', 'amber');
        else if (online.now >= online.tagReadyAt) { online.tagReadyAt = online.now + TAG_COOLDOWN_MS / 1000; net.tag(); }
      } else if (a === 'cycle-item') {
        if (online.now - online.itemTapAt < 1.4) { online.itemTapAt = -9; onlineUseItem(online.selectedItem); }
        else {
          const order = ['decoy', 'boost', 'jammer'];
          online.selectedItem = order[(order.indexOf(online.selectedItem) + 1) % order.length];
          online.itemTapAt = online.now;
          hud.feed(`Item: ${ITEMS[online.selectedItem].label} — tap ITEM again to use`, 'amber');
        }
      } else if (ITEMS[a]) onlineUseItem(a);
    }
    const exhausted = online.stamina <= 0.02;
    p.sprint = inp.sprint && inp.moving && !exhausted;
    p.crouch = inp.crouch; p.flashlight = inp.flashlight; p.yaw = inp.yaw;
    online.stamina = p.sprint ? Math.max(0, online.stamina - dt * 0.22)
      : Math.min(1, online.stamina + dt * (inp.moving ? 0.11 : 0.2));
    const frozen = online.phase === 'hiding' && p.role === 'hunter';
    if (p.state === 'alive' && !frozen) pSpeed = moveEntity(p, inp.dx, inp.dz, dt, cityScene.city.buildings);
    net.sendInput({ dx: inp.dx, dz: inp.dz, sprint: p.sprint, crouch: p.crouch, yaw: inp.yaw, flashlight: p.flashlight });
    if (pSpeed > 0.6 && p.role === 'runner') {
      p.printAcc = (p.printAcc || 0) + pSpeed * dt;
      if (p.printAcc > 1.35) { p.printAcc = 0; footprints.add(p.x, p.z, p.yaw, online.now, { crouch: p.crouch, owner: p.id }); }
    }
    chaseCam.update(dt, p, input.camYaw, input.camPitch, cityScene.city.buildings);
    weather.update(dt, p); weather.followSun({ x: p.x, y: 0, z: p.z });
  }
  let alive = 0, hunter = null;
  const radarEntities = [];
  for (const rec of online.entities.values()) {
    const e = rec.entity;
    if (e.role === 'runner' && e.state === 'alive') alive++;
    if (e.role === 'hunter' && (!hunter || (p && dist(e, p) < dist(hunter, p)))) hunter = e;
    if (!e.isLocal) {
      rec.remote.update(performance.now(), dt);
      if (rec.remote.speed > 0.8 && e.role === 'runner' && e.state === 'alive') {
        e.printAcc = (e.printAcc || 0) + rec.remote.speed * dt;
        if (e.printAcc > 1.35) { e.printAcc = 0; footprints.add(e.x, e.z, e.yaw, online.now, { crouch: e.crouch, owner: e.id }); }
      }
      if (online.phase === 'playing' && e.sprint && p && dist(e, p) < 44 && !e.jammed) hud.ping(e.x, e.z, 'sound');
      if (e.state !== 'escaped') {
        if (e.role === 'hunter') {
          // fellow seekers always; enemy seeker only when revealed by noise
          if (p?.role === 'hunter' || (online.now < online.hunterRevealUntil && !p?.jammed)) radarEntities.push(e);
        } else if (p?.role === 'hunter') {
          // seekers do NOT get free hider radar: sprint noise within range only
          if (e.sprint && p && dist(e, p) < 44 && !e.jammed) radarEntities.push(e);
        } else radarEntities.push(e); // hiders see teammates
      }
    }
    animateAvatar(e, dt, e.isLocal ? pSpeed : rec.remote.speed);
  }
  footprints.update(online.now);
  if (p && hunter && p.role === 'runner') {
    const dH = dist(p, hunter);
    audio.heartbeat(dt, Math.max(0, 1 - dH / 26));
    online.detection = Math.max(0, Math.min(1, 1 - dH / 34));
  } else online.detection = Math.max(0, online.detection - dt);
  // seeker blind overlay during hide phase
  const blind = $('blind-overlay');
  if (blind) {
    const showBlind = online.phase === 'hiding' && online.role === 'hunter';
    blind.classList.toggle('hidden', !showBlind);
    if (showBlind) $('blind-count').textContent = String(Math.max(0, Math.ceil(online.hideTimeLeft)));
  }
  const phaseText = online.phase === 'hiding'
    ? (online.role === 'hunter'
        ? `🙈 BLINDED — SEEK IN ${Math.ceil(online.hideTimeLeft)}s`
        : `🙈 HIDE! SEEKER IN ${Math.ceil(online.hideTimeLeft)}s`)
    : online.extractionOpen ? 'EXTRACTION OPEN'
    : online.role === 'hunter' ? `FIND ${alive} HIDER(S)` : 'STAY HIDDEN';
  hud.update({
    timeLeft: online.phase === 'hiding' ? online.hideTimeLeft : timeLeft, phaseText,
    aliveCount: alive, stamina: online.stamina,
    tagReady: 1 - Math.max(0, online.tagReadyAt - online.now) / (TAG_COOLDOWN_MS / 1000),
    detection: online.detection,
    inCamo: p ? inCamo(p, cityScene.city.camoZones) : false,
    jammed: !!p?.jammed, boosted: false, weatherLabel: weather.label,
    cooldowns: Object.fromEntries(Object.entries(online.cooldowns).map(([k, until]) => [k, Math.max(0, (until - online.now) * 1000)])),
  });
  if (p) hud.drawRadar({
    player: p, camYaw: input.camYaw, entities: radarEntities,
    extraction: online.extractionZones, extractionOpen: online.extractionOpen, jammed: !!p.jammed,
  });
}
function stopOnline(keepEntities = false) {
  online.active = false;
  $('blind-overlay')?.classList.add('hidden');
  if (online.raf) cancelAnimationFrame(online.raf);
  online.raf = null;
  if (!keepEntities) {
    for (const rec of online.entities.values()) cityScene.scene.remove(rec.entity.mesh);
    online.entities.clear(); online.player = null;
  }
}

/* ---------------- boot ---------------- */
document.addEventListener('pointerdown', () => audio.resume(), { once: true });
renderProfileStrip(); fillSettings(); updateMuteBtn();
if (!profile.name) openProfile(); else showScreen('menu');
// reconnect to a previous room if the page was reloaded mid-lobby/match
if (profile.name && net.tryRejoin()) toast('Reconnecting to your previous room…');
void THREE; // (three is used via submodules; keeps bundlers honest)
