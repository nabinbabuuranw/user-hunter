// Bot smoke test: 2 bots play hide & seek locally + 10-player cap check.
// Usage: node scripts/bot-smoke.mjs
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../server/index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = (socket, event, predicate = null, timeout = 8000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`timeout waiting ${event}`)), timeout);
  const handler = (payload) => {
    if (predicate && !predicate(payload)) return;
    clearTimeout(timer); socket.off(event, handler); resolve(payload);
  };
  socket.on(event, handler);
});

const app = startServer(0, { countdownSeconds: 0.1, hideSeconds: 2, roundSeconds: 60 });
const { port } = await app.ready;
const url = `http://127.0.0.1:${port}`;
console.log('server', url);
const clients = [];
const connect = () => {
  const s = ioClient(url, { transports: ['websocket'], reconnection: false });
  clients.push(s); return s;
};
try {
  const host = connect(); const guest = connect();
  await Promise.all([host, guest].map((s) => waitFor(s, 'connect')));
  const joinedP = waitFor(host, 'room:joined');
  host.emit('room:create', { name: 'BotHost', color: '#ffc857' });
  const { code } = await joinedP;
  console.log('room code', code);
  const guestJoinedP = waitFor(guest, 'room:joined');
  guest.emit('room:join', { code, name: 'BotGuest', color: '#7fd1f0' });
  await guestJoinedP;
  host.emit('room:ready', { ready: true });
  guest.emit('room:ready', { ready: true });
  await sleep(150);
  const startedP = Promise.all([host, guest].map((s) => waitFor(s, 'game:started')));
  host.emit('game:start');
  const started = await startedP;
  console.log('roles', started.map((s) => s.youRole), 'hideSeconds', started[0].hideSeconds);
  if (started.filter((s) => s.youRole === 'hunter').length !== 1) throw new Error('expected 1 seeker');

  // collect states through hide phase into seek phase
  const states = [];
  host.on('game:state', (s) => states.push(s));
  const mover = setInterval(() => {
    for (const s of [host, guest]) s.emit('player:input', { dx: 1, dz: 0, sprint: true, yaw: 1.57 });
  }, 60);
  await sleep(3200);
  clearInterval(mover);
  const hiding = states.filter((s) => s.phase === 'hiding');
  const playing = states.filter((s) => s.phase === 'playing');
  console.log(`states hiding=${hiding.length} playing=${playing.length}`);
  if (!hiding.length || !playing.length) throw new Error('missing hide or seek phase states');
  const seekerId = hiding[0].players.find((p) => p.role === 'hunter').id;
  const hiderId = hiding[0].players.find((p) => p.role === 'runner').id;
  const seekerXs = hiding.map((s) => s.players.find((p) => p.id === seekerId).x);
  const hiderXs = hiding.map((s) => s.players.find((p) => p.id === hiderId).x);
  const seekerMoved = Math.max(...seekerXs) - Math.min(...seekerXs);
  const hiderMoved = Math.max(...hiderXs) - Math.min(...hiderXs);
  console.log(`hide phase movement: seeker=${seekerMoved.toFixed(2)}m hider=${hiderMoved.toFixed(2)}m`);
  if (seekerMoved > 0.01) throw new Error('seeker moved during hide phase!');
  if (hiderMoved < 1) throw new Error('hider did not move during hide phase');
  console.log('hidersLeft/seekers in seek snapshot:', playing[0].hidersLeft, playing[0].seekers);

  // 10-player cap: fill a fresh room, 11th must be rejected
  const capHost = connect(); await waitFor(capHost, 'connect');
  const capJoinedP = waitFor(capHost, 'room:joined');
  capHost.emit('room:create', { name: 'CapHost' });
  const cap = await capJoinedP;
  for (let i = 0; i < 9; i++) {
    const c = connect(); await waitFor(c, 'connect');
    const jp = waitFor(c, 'room:joined');
    c.emit('room:join', { code: cap.code, name: `Cap${i}` });
    await jp;
  }
  const eleventh = connect(); await waitFor(eleventh, 'connect');
  const errP = waitFor(eleventh, 'error:msg');
  eleventh.emit('room:join', { code: cap.code, name: 'Eleventh' });
  const err = await errP;
  console.log('11th player rejected:', err.message);
  if (!/full/i.test(err.message)) throw new Error('11th player not rejected as full');

  console.log('BOT SMOKE: PASS');
} finally {
  for (const c of clients) c.disconnect();
  await app.close();
}
