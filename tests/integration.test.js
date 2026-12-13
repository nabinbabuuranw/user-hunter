import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../server/index.js';
import { SPEEDS } from '../shared/constants.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function waitFor(socket, event, { timeout = 6000, predicate = null } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeout);
    const handler = (payload) => {
      if (predicate && !predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

test('integration: create/join/ready/start/move/rejoin over Socket.IO', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uh-integration-'));
  const app = startServer(0, {
    profileFile: path.join(dir, 'profiles.json'),
    countdownSeconds: 0.1,
    hunterReleaseDelayS: 0,
    roundSeconds: 120,
    graceMs: 10_000,
  });
  const address = await app.ready;
  const url = `http://127.0.0.1:${address.port}`;
  const clients = [];
  const connect = () => {
    const socket = ioClient(url, { transports: ['websocket'], reconnection: false });
    clients.push(socket);
    return socket;
  };

  try {
    const host = connect();
    const guest = connect();
    const guest2 = connect();
    await Promise.all([host, guest, guest2].map((s) => waitFor(s, 'connect')));

    // Profile registration.
    const profilePromise = waitFor(host, 'profile:data');
    host.emit('profile:register', { name: 'HostPlayer', color: '#ffc857' });
    const { profile } = await profilePromise;
    assert.equal(profile.name, 'HostPlayer');

    // Host creates a private room.
    const hostJoinedPromise = waitFor(host, 'room:joined');
    host.emit('room:create', { name: 'HostPlayer', color: '#ffc857' });
    const hostJoined = await hostJoinedPromise;
    assert.match(hostJoined.code, /^[A-Z2-9]{6}$/);
    assert.equal(hostJoined.hostId, hostJoined.youId);
    assert.ok(hostJoined.token);

    // Bad code is rejected with error:msg.
    const errorPromise = waitFor(guest, 'error:msg');
    guest.emit('room:join', { code: 'ZZZZZZ', name: 'GuestPlayer' });
    assert.match((await errorPromise).message, /not found/i);

    // Two guests join by code.
    const guestJoinedPromise = waitFor(guest, 'room:joined');
    guest.emit('room:join', { code: hostJoined.code, name: 'GuestPlayer', color: '#7fd1f0' });
    const guestJoined = await guestJoinedPromise;

    const guest2JoinedPromise = waitFor(guest2, 'room:joined');
    guest2.emit('room:join', { code: hostJoined.code, name: 'ThirdPlayer', color: '#ff8fab' });
    const guest2Joined = await guest2JoinedPromise;

    // Room state shows all three players.
    const roomStatePromise = waitFor(host, 'room:state', {
      predicate: (s) => s.players.length === 3,
    });
    guest.emit('room:ready', { ready: true });
    guest2.emit('room:ready', { ready: true });
    host.emit('room:ready', { ready: true });
    const roomState = await roomStatePromise;
    assert.equal(roomState.hostId, hostJoined.youId);
    assert.equal(roomState.phase, 'lobby');

    // Non-host cannot start.
    const startErrorPromise = waitFor(guest, 'error:msg');
    guest.emit('game:start');
    assert.match((await startErrorPromise).message, /host/i);

    // Host starts; everyone gets game:started with a role (1 hunter total).
    const startedPromises = [host, guest, guest2].map((s) => waitFor(s, 'game:started'));
    host.emit('game:start');
    const started = await Promise.all(startedPromises);
    assert.equal(started.filter((s) => s.youRole === 'hunter').length, 1);
    assert.equal(started.filter((s) => s.youRole === 'runner').length, 2);
    for (const s of started) {
      assert.ok(s.endsAt > Date.now());
      assert.ok(['clear', 'rain', 'fog'].includes(s.weather));
      assert.equal(s.extractionZones.length, 2);
    }

    // Collect authoritative states while everyone sprints east with an
    // oversized input vector; movement must stay within the speed cap.
    const states = [];
    const onState = (state) => { if (state.phase === 'playing') states.push(state); };
    host.on('game:state', onState);
    const inputTimer = setInterval(() => {
      for (const s of [host, guest, guest2]) {
        s.emit('player:input', { seq: 1, dx: 50, dz: 50, sprint: true, crouch: false, yaw: 0, flashlight: false });
      }
    }, 50);
    await sleep(1200);
    clearInterval(inputTimer);
    host.off('game:state', onState);

    assert.ok(states.length >= 5, `received ${states.length} game:state snapshots`);
    const maxSpeed = SPEEDS.hunterSprint; // fastest possible (no boost used)
    let someoneMoved = false;
    for (let i = 1; i < states.length; i++) {
      const dt = (states[i].t - states[i - 1].t) / 1000;
      if (dt <= 0) continue;
      for (const player of states[i].players) {
        const prev = states[i - 1].players.find((p) => p.id === player.id);
        if (!prev) continue;
        const moved = Math.hypot(player.x - prev.x, player.z - prev.z);
        if (moved > 0.01) someoneMoved = true;
        assert.ok(
          moved / dt <= maxSpeed * 1.2 + 0.5,
          `player ${player.id} speed ${moved / dt} exceeds cap ${maxSpeed}`,
        );
      }
    }
    assert.ok(someoneMoved, 'at least one player moved under input');

    // Disconnect + rejoin with token restores the same player id.
    guest2.disconnect();
    await sleep(200);
    const rejoinedClient = connect();
    await waitFor(rejoinedClient, 'connect');
    const rejoinedPromise = waitFor(rejoinedClient, 'room:joined');
    rejoinedClient.emit('room:rejoin', { code: hostJoined.code, token: guest2Joined.token });
    const rejoined = await rejoinedPromise;
    assert.equal(rejoined.youId, guest2Joined.youId);
    assert.equal(rejoined.code, hostJoined.code);

    // Item use flows through without error (decoy event broadcast).
    const decoyPromise = waitFor(host, 'game:event', { predicate: (e) => e.type === 'decoy' });
    guest.emit('player:item', { item: 'decoy' });
    const decoy = await decoyPromise;
    assert.equal(decoy.byId, guestJoined.youId);
  } finally {
    for (const client of clients) client.disconnect();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
