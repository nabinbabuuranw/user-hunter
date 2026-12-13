// Room management: private rooms by 6-char code, quick-match queue,
// host tracking/migration, and reconnection tokens with a grace period.
import crypto from 'node:crypto';
import { MAX_PLAYERS } from '../shared/constants.js';
import { GameRoom } from './game.js';
import { sanitizeName, sanitizeColor } from './validation.js';

// Unambiguous alphabet: no 0/O, 1/I/L confusion when read aloud.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
export const DEFAULT_GRACE_MS = 30_000;

export function generateRoomCode(rng = Math.random) {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(rng() * CODE_ALPHABET.length) % CODE_ALPHABET.length];
  }
  return code;
}

export function normalizeCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

class Room {
  constructor(code, isPublic, gameOptions) {
    this.code = code;
    this.isPublic = isPublic;
    this.hostId = null;
    this.members = new Map(); // playerId -> member
    this.game = new GameRoom({ ...gameOptions, code });
    this.overHandled = false; // server flag: game:over already broadcast
    this.createdAt = Date.now();
  }

  get size() {
    return this.members.size;
  }

  get isFull() {
    return this.members.size >= MAX_PLAYERS;
  }

  get isEmpty() {
    return this.members.size === 0;
  }

  roomState() {
    return this.game.roomState(this.hostId);
  }
}

export class RoomManager {
  constructor(options = {}) {
    this.rooms = new Map(); // code -> Room
    this.rng = options.rng ?? Math.random;
    this.graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
    this.gameOptions = options.gameOptions ?? {};
  }

  getRoom(code) {
    return this.rooms.get(normalizeCode(code)) ?? null;
  }

  _uniqueCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = generateRoomCode(this.rng);
      if (!this.rooms.has(code)) return code;
    }
    // Astronomically unlikely; fall back to crypto randomness.
    let code;
    do {
      code = generateRoomCode(() => crypto.randomInt(0, 100000) / 100000);
    } while (this.rooms.has(code));
    return code;
  }

  _addMember(room, { name, color, socketId = null }) {
    const playerId = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString('hex');
    const member = {
      id: playerId,
      name: sanitizeName(name),
      color: sanitizeColor(color),
      token,
      socketId,
      connected: true,
      disconnectTimer: null,
      joinedAt: Date.now(),
    };
    const added = room.game.addPlayer(playerId, member.name, member.color);
    if (!added.ok) return { ok: false, error: added.error };
    room.members.set(playerId, member);
    if (!room.hostId) room.hostId = playerId;
    return { ok: true, room, player: member, token };
  }

  /** Create a private (default) or public room; creator becomes host. */
  createRoom({ name, color, socketId = null, isPublic = false } = {}) {
    const code = this._uniqueCode();
    const room = new Room(code, isPublic, this.gameOptions);
    this.rooms.set(code, room);
    const result = this._addMember(room, { name, color, socketId });
    if (!result.ok) {
      this.rooms.delete(code);
      return result;
    }
    return result;
  }

  joinRoom(code, { name, color, socketId = null } = {}) {
    const room = this.getRoom(code);
    if (!room) return { ok: false, error: 'Room not found. Check the code and try again.' };
    if (room.isFull) return { ok: false, error: 'Room is full' };
    if (room.game.phase === 'playing' || room.game.phase === 'countdown') {
      return { ok: false, error: 'That round has already started' };
    }
    return this._addMember(room, { name, color, socketId });
  }

  /** Fill an open public lobby if one exists, otherwise create a public room. */
  quickMatch({ name, color, socketId = null } = {}) {
    for (const room of this.rooms.values()) {
      if (room.isPublic && !room.isFull && room.game.phase === 'lobby') {
        return this._addMember(room, { name, color, socketId });
      }
    }
    return this.createRoom({ name, color, socketId, isPublic: true });
  }

  /**
   * Remove a member for good (explicit leave or grace expiry).
   * Migrates host to the longest-present remaining member and deletes
   * the room when it becomes empty. Returns the room, or null.
   */
  leaveRoom(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return null;
    const member = room.members.get(playerId);
    if (member?.disconnectTimer) clearTimeout(member.disconnectTimer);
    room.members.delete(playerId);
    room.game.removePlayer(playerId);
    if (room.isEmpty) {
      this.rooms.delete(room.code);
      return room;
    }
    if (room.hostId === playerId) {
      room.hostId = room.members.keys().next().value;
    }
    return room;
  }

  /**
   * Mark a member disconnected and start the reconnection grace timer.
   * onExpire(room) fires if they do not return in time.
   */
  disconnect(code, playerId, onExpire = null) {
    const room = this.getRoom(code);
    const member = room?.members.get(playerId);
    if (!room || !member) return null;
    member.connected = false;
    member.socketId = null;
    room.game.setConnected(playerId, false);
    if (member.disconnectTimer) clearTimeout(member.disconnectTimer);
    member.disconnectTimer = setTimeout(() => {
      member.disconnectTimer = null;
      const after = this.leaveRoom(room.code, playerId);
      if (after && onExpire) onExpire(after);
    }, this.graceMs);
    member.disconnectTimer.unref?.();
    return room;
  }

  /** Rejoin with the token issued at join time; restores the same player id. */
  rejoin(code, token, socketId = null) {
    const room = this.getRoom(code);
    if (!room) return { ok: false, error: 'Room not found. It may have closed.' };
    if (typeof token !== 'string' || token.length === 0) {
      return { ok: false, error: 'Missing reconnection token' };
    }
    for (const member of room.members.values()) {
      // Constant-time compare where lengths match.
      const a = Buffer.from(member.token);
      const b = Buffer.from(token);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        if (member.disconnectTimer) {
          clearTimeout(member.disconnectTimer);
          member.disconnectTimer = null;
        }
        member.connected = true;
        member.socketId = socketId;
        room.game.setConnected(member.id, true);
        return { ok: true, room, player: member, token: member.token };
      }
    }
    return { ok: false, error: 'Invalid reconnection token' };
  }

  /** Delete rooms with no members. Returns how many were removed. */
  cleanupEmpty() {
    let removed = 0;
    for (const [code, room] of this.rooms) {
      if (room.isEmpty) {
        this.rooms.delete(code);
        removed += 1;
      }
    }
    return removed;
  }

  /** Clear all grace timers (server shutdown / tests). */
  dispose() {
    for (const room of this.rooms.values()) {
      for (const member of room.members.values()) {
        if (member.disconnectTimer) clearTimeout(member.disconnectTimer);
      }
    }
    this.rooms.clear();
  }
}
