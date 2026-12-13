// USER HUNTER — EXTREME server: Express static hosting + Socket.IO.
// Serves ../client at / and ../shared at /shared so the browser can import
// the same constants/city modules the server simulates with.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { TICK_HZ } from '../shared/constants.js';
import { RoomManager } from './rooms.js';
import { ProfileStore } from './profiles.js';
import { RateLimiter, sanitizeName, sanitizeColor } from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.join(__dirname, '..', 'client');
const SHARED_DIR = path.join(__dirname, '..', 'shared');

/**
 * Start the game server.
 * options: { profileFile, countdownSeconds, hunterReleaseDelayS,
 *            roundSeconds, graceMs } — mainly for tests.
 * Returns { server, io, rooms, profiles, ready, close }.
 */
export function startServer(port = 3000, options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/shared', express.static(SHARED_DIR));
  app.use(express.static(CLIENT_DIR));
  app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.rooms.size }));

  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: true } });

  const rooms = new RoomManager({
    graceMs: options.graceMs,
    gameOptions: {
      countdownSeconds: options.countdownSeconds,
      hideSeconds: options.hideSeconds ?? options.hunterReleaseDelayS,
      roundSeconds: options.roundSeconds,
    },
  });
  const profiles = new ProfileStore(options.profileFile);
  // Input arrives at up to ~30Hz from a client; allow bursts, cap floods.
  const inputLimiter = new RateLimiter({ capacity: 90, refillPerSec: 45 });
  const actionLimiter = new RateLimiter({ capacity: 10, refillPerSec: 5 });

  const emitError = (socket, message) => socket.emit('error:msg', { message });
  const broadcastRoomState = (room) => io.to(room.code).emit('room:state', room.roomState());
  const broadcastEvents = (room) => {
    for (const event of room.game.drainEvents()) io.to(room.code).emit('game:event', event);
  };

  function handleGameOver(room) {
    if (room.overHandled || room.game.phase !== 'over') return;
    room.overHandled = true;
    const results = room.game.results ?? [];
    for (const result of results) {
      profiles.recordResult(result.name, {
        outcome: result.outcome,
        xpGained: result.xpGained,
        tagsInRound: result.tags,
      });
    }
    io.to(room.code).emit('game:over', {
      winner: room.game.winner,
      reason: room.game.endReason,
      results: results.map(({ id, name, role, finalRole, outcome, xpGained, tags }) => ({
        id, name, role, finalRole, outcome, xpGained, xp: xpGained, tags,
      })),
      leaderboard: profiles.leaderboard(10),
    });
    broadcastRoomState(room);
  }

  function sendGameStarted(room) {
    for (const member of room.members.values()) {
      if (!member.socketId) continue;
      const player = room.game.players.get(member.id);
      io.to(member.socketId).emit('game:started', {
        youRole: player?.role ?? null,
        mode: 'hide-and-seek',
        hideSeconds: room.game.hideSeconds,
        hidingAt: room.game.hidingAt,
        seekAt: room.game.playingAt,
        endsAt: room.game.endsAt,
        weather: room.game.weather,
        timeOfDay: room.game.timeOfDay,
        extractionZones: room.game.city.extractionZones,
      });
    }
  }

  function leaveCurrentRoom(socket, { permanent = true } = {}) {
    const { code, playerId } = socket.data;
    if (!code || !playerId) return;
    socket.leave(code);
    socket.data.code = null;
    socket.data.playerId = null;
    if (permanent) {
      const room = rooms.leaveRoom(code, playerId);
      if (room && !room.isEmpty) {
        broadcastEvents(room);
        broadcastRoomState(room);
        handleGameOver(room);
      }
    }
  }

  function joinSocketToRoom(socket, result) {
    const { room, player, token } = result;
    socket.data.code = room.code;
    socket.data.playerId = player.id;
    socket.join(room.code);
    socket.emit('room:joined', {
      code: room.code,
      youId: player.id,
      token,
      hostId: room.hostId,
    });
    const profile = profiles.getOrCreate(player.name, player.color);
    socket.emit('profile:data', { profile });
    broadcastRoomState(room);
    if (['countdown', 'hiding', 'playing'].includes(room.game.phase)) {
      sendGameStarted(room);
      socket.emit('game:state', room.game.stateSnapshot());
    }
  }

  io.on('connection', (socket) => {
    socket.data.code = null;
    socket.data.playerId = null;

    const guard = (fn) => (payload) => {
      try {
        fn(payload && typeof payload === 'object' ? payload : {});
      } catch (err) {
        emitError(socket, 'Something went wrong. Please try again.');
        console.error('[user-hunter] handler error:', err);
      }
    };
    const currentRoom = () => (socket.data.code ? rooms.getRoom(socket.data.code) : null);

    socket.on('profile:register', guard(({ name, color }) => {
      const profile = profiles.getOrCreate(sanitizeName(name), sanitizeColor(color));
      socket.emit('profile:data', { profile });
    }));

    socket.on('room:create', guard(({ name, color }) => {
      leaveCurrentRoom(socket);
      const result = rooms.createRoom({
        name, color, socketId: socket.id, isPublic: false,
      });
      if (!result.ok) return emitError(socket, result.error);
      joinSocketToRoom(socket, result);
    }));

    socket.on('room:join', guard(({ code, name, color }) => {
      leaveCurrentRoom(socket);
      const result = rooms.joinRoom(code, { name, color, socketId: socket.id });
      if (!result.ok) return emitError(socket, result.error);
      joinSocketToRoom(socket, result);
    }));

    socket.on('match:quick', guard(({ name, color }) => {
      leaveCurrentRoom(socket);
      const result = rooms.quickMatch({ name, color, socketId: socket.id });
      if (!result.ok) return emitError(socket, result.error);
      joinSocketToRoom(socket, result);
    }));

    socket.on('room:rejoin', guard(({ code, token }) => {
      const result = rooms.rejoin(code, token, socket.id);
      if (!result.ok) return emitError(socket, result.error);
      joinSocketToRoom(socket, result);
    }));

    socket.on('room:ready', guard(({ ready }) => {
      const room = currentRoom();
      if (!room) return emitError(socket, 'You are not in a room');
      room.game.setReady(socket.data.playerId, ready === true);
      broadcastRoomState(room);
    }));

    socket.on('game:start', guard(() => {
      const room = currentRoom();
      if (!room) return emitError(socket, 'You are not in a room');
      if (room.hostId !== socket.data.playerId) {
        return emitError(socket, 'Only the host can start the round');
      }
      const started = room.game.start();
      if (!started.ok) return emitError(socket, started.error);
      room.overHandled = false;
      sendGameStarted(room);
      broadcastRoomState(room);
      io.to(room.code).emit('game:state', room.game.stateSnapshot());
    }));

    socket.on('player:input', guard((payload) => {
      if (!inputLimiter.allow(socket.id)) return; // drop floods silently
      const room = currentRoom();
      if (!room) return;
      room.game.applyInput(socket.data.playerId, payload);
    }));

    socket.on('player:tag', guard(() => {
      if (!actionLimiter.allow(socket.id)) return;
      const room = currentRoom();
      if (!room) return emitError(socket, 'You are not in a room');
      const result = room.game.tryTag(socket.data.playerId);
      broadcastEvents(room);
      if (!result.ok && result.error !== 'No runner in range') emitError(socket, result.error);
      handleGameOver(room);
    }));

    socket.on('player:item', guard(({ item }) => {
      if (!actionLimiter.allow(socket.id)) return;
      const room = currentRoom();
      if (!room) return emitError(socket, 'You are not in a room');
      const result = room.game.useItem(socket.data.playerId, item);
      broadcastEvents(room);
      if (!result.ok) emitError(socket, result.error);
    }));

    socket.on('room:leave', guard(() => leaveCurrentRoom(socket)));

    socket.on('disconnect', () => {
      inputLimiter.remove(socket.id);
      actionLimiter.remove(socket.id);
      const { code, playerId } = socket.data;
      if (!code || !playerId) return;
      const room = rooms.disconnect(code, playerId, (after) => {
        if (!after.isEmpty) {
          broadcastEvents(after);
          broadcastRoomState(after);
          handleGameOver(after);
        }
      });
      if (room && !room.isEmpty) broadcastRoomState(room);
    });
  });

  // Authoritative simulation loop: tick active rooms, broadcast snapshots.
  const tickMs = 1000 / TICK_HZ;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.rooms.values()) {
      const { phase } = room.game;
      if (!['countdown', 'hiding', 'playing'].includes(phase)) continue;
      room.game.tick(1 / TICK_HZ, now);
      broadcastEvents(room);
      io.to(room.code).emit('game:state', room.game.stateSnapshot(now));
      handleGameOver(room);
    }
  }, tickMs);
  timer.unref?.();

  const ready = new Promise((resolve) => {
    server.listen(port, () => resolve(server.address()));
  });

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    rooms.dispose();
    await new Promise((resolve) => io.close(() => resolve()));
    if (server.listening) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
  }

  return { server, io, rooms, profiles, ready, close };
}

// Only listen when run directly (`node server/index.js`), not when imported.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const { ready } = startServer(port);
  ready.then((address) => {
    console.log(`USER HUNTER — EXTREME server listening on http://localhost:${address.port}`);
  });
}
