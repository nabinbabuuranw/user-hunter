import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, generateRoomCode, CODE_ALPHABET, CODE_LENGTH } from '../server/rooms.js';
import { MAX_PLAYERS } from '../shared/constants.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('room codes: format, unambiguous alphabet, uniqueness', () => {
  for (let i = 0; i < 200; i++) {
    const code = generateRoomCode();
    assert.equal(code.length, CODE_LENGTH);
    for (const ch of code) assert.ok(CODE_ALPHABET.includes(ch), `char ${ch}`);
    assert.ok(!/[01ILO]/.test(code), 'no ambiguous characters');
  }
  const manager = new RoomManager();
  const codes = new Set();
  for (let i = 0; i < 50; i++) {
    const { room } = manager.createRoom({ name: `Host${i}` });
    assert.ok(!codes.has(room.code), 'code unique among live rooms');
    codes.add(room.code);
  }
  manager.dispose();
});

test('create + join by code (case-insensitive), host is creator', () => {
  const manager = new RoomManager();
  const created = manager.createRoom({ name: 'Host', color: '#ffc857' });
  assert.equal(created.ok, true);
  assert.equal(created.room.hostId, created.player.id);
  assert.ok(created.token.length >= 32);

  const joined = manager.joinRoom(created.room.code.toLowerCase(), { name: 'Guest' });
  assert.equal(joined.ok, true);
  assert.equal(joined.room.size, 2);
  assert.notEqual(joined.player.id, created.player.id);
  assert.notEqual(joined.token, created.token);
  manager.dispose();
});

test('join errors: unknown code and full room', () => {
  const manager = new RoomManager();
  assert.equal(manager.joinRoom('ZZZZZZ', { name: 'X' }).ok, false);
  assert.equal(manager.joinRoom('', { name: 'X' }).ok, false);
  assert.equal(manager.joinRoom(null, { name: 'X' }).ok, false);

  const { room } = manager.createRoom({ name: 'Host' });
  for (let i = 1; i < MAX_PLAYERS; i++) {
    assert.equal(manager.joinRoom(room.code, { name: `P${i}` }).ok, true);
  }
  const overflow = manager.joinRoom(room.code, { name: 'OneTooMany' });
  assert.equal(overflow.ok, false);
  assert.match(overflow.error, /full/i);
  manager.dispose();
});

test('quick match fills an open public room before creating a new one', () => {
  const manager = new RoomManager();
  const priv = manager.createRoom({ name: 'PrivateHost' });
  const first = manager.quickMatch({ name: 'A' });
  assert.equal(first.ok, true);
  assert.notEqual(first.room.code, priv.room.code, 'private room not used for quick match');
  assert.equal(first.room.isPublic, true);
  const second = manager.quickMatch({ name: 'B' });
  assert.equal(second.room.code, first.room.code, 'second player joins same public room');
  manager.dispose();
});

test('host migration on leave; empty room is deleted', () => {
  const manager = new RoomManager();
  const host = manager.createRoom({ name: 'Host' });
  const guest = manager.joinRoom(host.room.code, { name: 'Guest' });
  const guest2 = manager.joinRoom(host.room.code, { name: 'Guest2' });

  manager.leaveRoom(host.room.code, host.player.id);
  assert.equal(host.room.hostId, guest.player.id, 'earliest remaining member becomes host');

  manager.leaveRoom(host.room.code, guest.player.id);
  assert.equal(host.room.hostId, guest2.player.id);
  manager.leaveRoom(host.room.code, guest2.player.id);
  assert.equal(manager.getRoom(host.room.code), null, 'empty room cleaned up');
  manager.dispose();
});

test('reconnection token restores the same player; wrong token rejected', async () => {
  const manager = new RoomManager({ graceMs: 5000 });
  const host = manager.createRoom({ name: 'Host' });
  const guest = manager.joinRoom(host.room.code, { name: 'Guest' });

  manager.disconnect(host.room.code, guest.player.id);
  assert.equal(host.room.members.get(guest.player.id).connected, false);
  assert.equal(manager.rejoin(host.room.code, 'wrong-token').ok, false);
  assert.equal(manager.rejoin('ZZZZZZ', guest.token).ok, false);

  const rejoined = manager.rejoin(host.room.code, guest.token, 'new-socket');
  assert.equal(rejoined.ok, true);
  assert.equal(rejoined.player.id, guest.player.id, 'same player id restored');
  assert.equal(rejoined.player.connected, true);
  assert.equal(rejoined.player.socketId, 'new-socket');
  manager.dispose();
});

test('grace expiry removes the player and migrates host', async () => {
  const manager = new RoomManager({ graceMs: 30 });
  const host = manager.createRoom({ name: 'Host' });
  const guest = manager.joinRoom(host.room.code, { name: 'Guest' });

  let expiredRoom = null;
  manager.disconnect(host.room.code, host.player.id, (room) => { expiredRoom = room; });
  await sleep(90);
  assert.ok(expiredRoom, 'expiry callback fired');
  assert.equal(host.room.members.has(host.player.id), false);
  assert.equal(host.room.hostId, guest.player.id);
  assert.equal(manager.rejoin(host.room.code, host.token).ok, false, 'token dead after expiry');
  manager.dispose();
});
