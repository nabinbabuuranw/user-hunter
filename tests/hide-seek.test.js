import test from 'node:test';
import assert from 'node:assert/strict';
import { GameRoom } from '../server/game.js';
import { RoomManager } from '../server/rooms.js';
import {
  MIN_PLAYERS, MAX_PLAYERS, WORLD, HIDE_SECONDS, TAG_RANGE,
} from '../shared/constants.js';
import {
  generateCity, zoneAt, terrainFactor, inRiver, onBridge, collide,
} from '../shared/city.js';

function makeGame(playerCount, options = {}) {
  const game = new GameRoom({ rng: () => 0, countdownSeconds: 0, ...options });
  for (let i = 1; i <= playerCount; i++) game.addPlayer(`p${i}`, `Player${i}`, '#b6f09c');
  return game;
}

test('player counts: min 2 to start, max 10 in room', () => {
  assert.equal(MIN_PLAYERS, 2);
  assert.equal(MAX_PLAYERS, 10);
  assert.equal(makeGame(1).start().ok, false, 'solo cannot start');
  assert.equal(makeGame(2).start().ok, true, '2 players can start');

  const manager = new RoomManager();
  const { room } = manager.createRoom({ name: 'Host' });
  for (let i = 1; i < MAX_PLAYERS; i++) {
    assert.equal(manager.joinRoom(room.code, { name: `P${i}` }).ok, true);
  }
  assert.equal(room.size, 10);
  const overflow = manager.joinRoom(room.code, { name: 'Eleventh' });
  assert.equal(overflow.ok, false);
  assert.match(overflow.error, /full/i);
  manager.dispose();
});

test('10-player round: exactly 1 seeker, 9 hiders', () => {
  const game = makeGame(10, { hideSeconds: 0 });
  const started = game.start(1_000_000);
  assert.equal(started.ok, true);
  const roles = [...game.players.values()].map((p) => p.role);
  assert.equal(roles.filter((r) => r === 'hunter').length, 1);
  assert.equal(roles.filter((r) => r === 'runner').length, 9);
});

test('hide phase: default 20s, seeker frozen + cannot tag/use items, hiders move', () => {
  assert.equal(HIDE_SECONDS, 20);
  const game = makeGame(3); // default hideSeconds
  const now = 1_000_000;
  assert.equal(game.start(now).ok, true);
  game.tick(0.05, now); // countdown(0) -> hiding
  assert.equal(game.phase, 'hiding');
  assert.ok(game.hideTimeLeftSeconds(now) > 19);

  const seeker = game.players.get('p1');
  const hider = game.players.get('p2');
  seeker.x = 0; seeker.z = 0; hider.x = 1; hider.z = 0;
  assert.equal(game.tryTag('p1', now + 100).ok, false, 'no tagging while blinded');
  assert.equal(game.useItem('p1', 'boost', now + 100).ok, false, 'seeker items locked');
  assert.equal(game.useItem('p2', 'boost', now + 100).ok, true, 'hider items allowed');

  game.applyInput('p1', { dx: 1, dz: 0, sprint: true });
  game.applyInput('p2', { dx: 1, dz: 0, sprint: true });
  game.tick(0.05, now + 5000);
  assert.equal(seeker.x, 0, 'seeker frozen');
  assert.ok(hider.x > 1, 'hider scattered');

  // seek phase begins after hide timer
  game.tick(0.05, now + HIDE_SECONDS * 1000 + 50);
  assert.equal(game.phase, 'playing');
  assert.ok(game.drainEvents().some((e) => e.type === 'seekStarted'));
});

test('caught hider becomes seeker and can catch; seekers win when all caught', () => {
  const game = makeGame(3, { hideSeconds: 0 });
  const now = 1_000_000;
  game.start(now);
  game.tick(0.05, now);
  const [seeker, h1, h2] = ['p1', 'p2', 'p3'].map((id) => game.players.get(id));
  seeker.x = 0; seeker.z = 0; h1.x = 1; h1.z = 0; h2.x = 200; h2.z = 0;
  const hit = game.tryTag('p1', now);
  assert.equal(hit.ok, true);
  assert.equal(h1.role, 'hunter');
  assert.equal(h1.state, 'alive');
  assert.equal(game.hidersAlive().length, 1);
  assert.equal(game.phase, 'playing', 'round continues with 1 hider left');

  // converted seeker catches the last hider -> seekers win
  h1.x = 200; h1.z = 1;
  const hit2 = game.tryTag('p2', now + 5000);
  assert.equal(hit2.ok, true);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'hunter');
  const r1 = game.results.find((r) => r.id === 'p2');
  assert.equal(r1.outcome, 'captured');
  assert.equal(r1.role, 'runner', 'result keeps original role');
  assert.equal(r1.finalRole, 'hunter');
});

test('hiders win by surviving the seek timer', () => {
  const game = makeGame(2, { hideSeconds: 0, roundSeconds: 60 });
  const now = 1_000_000;
  game.start(now);
  game.tick(0.05, now);
  game.tick(0.05, now + 61_000);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'runners');
  assert.equal(game.endReason, 'time_out');
});

test('hiders win by extraction even if others were caught', () => {
  const game = makeGame(3, { hideSeconds: 0 });
  const now = 1_000_000;
  game.start(now);
  game.tick(0.05, now);
  const [seeker, h1, h2] = ['p1', 'p2', 'p3'].map((id) => game.players.get(id));
  seeker.x = 0; seeker.z = 0; h1.x = 1; h1.z = 0;
  assert.equal(game.tryTag('p1', now).ok, true); // h1 converted
  const zone = game.city.extractionZones[0];
  h2.x = zone.x; h2.z = zone.z;
  game.endsAt = now + 30_000; // extraction open (last 90s)
  game.tick(0.05, now + 100);
  assert.equal(h2.state, 'escaped');
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'runners');
});

test('snapshot exposes hide phase + counts', () => {
  const game = makeGame(4);
  const now = 1_000_000;
  game.start(now);
  game.tick(0.05, now);
  const snap = game.stateSnapshot(now);
  assert.equal(snap.phase, 'hiding');
  assert.equal(snap.hidersLeft, 3);
  assert.equal(snap.seekers, 1);
  assert.ok(snap.hideTimeLeft > 19 && snap.hideTimeLeft <= 20);
});

test('open world: 720m, all zones present, spawns valid, river/bridges', () => {
  assert.equal(WORLD.size, 720);
  const city = generateCity();
  const zones = new Set();
  for (let x = -350; x <= 350; x += 25)
    for (let z = -350; z <= 350; z += 25) zones.add(zoneAt(x, z));
  for (const z of ['downtown', 'forest', 'hills', 'market', 'park', 'village', 'meadow', 'river']) {
    assert.ok(zones.has(z), `zone ${z} exists`);
  }
  assert.ok(city.buildings.length > 250, `buildings/stalls/houses: ${city.buildings.length}`);
  assert.ok(city.camoZones.length > 150, `hiding spots: ${city.camoZones.length}`);
  assert.ok(city.props.filter((p) => p.type === 'tree').length > 800, 'forest trees');
  assert.ok(city.props.filter((p) => p.type === 'stall').length > 80, 'market stalls');
  assert.equal(city.extractionZones.length, 4);
  // every spawn resolves inside the world and out of buildings
  for (const s of [city.spawns.hunter, ...city.spawns.runners]) {
    const f = collide(s, 0.45, city.buildings);
    assert.ok(Math.abs(f.x) < WORLD.half && Math.abs(f.z) < WORLD.half);
  }
  assert.equal(city.spawns.runners.length, 9, 'spawn for every hider in a 10p room');
  // river slows wading, bridges are full speed
  assert.equal(inRiver({ x: 100, z: 225 }), true);
  assert.equal(onBridge({ x: 0, z: 225 }), true);
  assert.equal(terrainFactor({ x: 100, z: 225 }), 0.45);
  assert.equal(terrainFactor({ x: 0, z: 225 }), 1);
  assert.equal(terrainFactor({ x: 0, z: 0 }), 1);
  // deterministic: same seed, same world
  const again = generateCity();
  assert.equal(again.buildings.length, city.buildings.length);
  assert.equal(again.buildings[10].x, city.buildings[10].x);
});
