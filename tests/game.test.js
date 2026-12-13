import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GameRoom, speedForPlayer, isExtractionOpen, computeXp } from '../server/game.js';
import { ProfileStore } from '../server/profiles.js';
import {
  SPEEDS, TAG_RANGE, TAG_COOLDOWN_MS, EXTRACTION, XP, levelForXp, PLAYER_RADIUS,
} from '../shared/constants.js';

// rng () => 0 makes player 'p1' the hunter and picks first weather/time.
function makeGame(playerCount = 3, options = {}) {
  const game = new GameRoom({
    rng: () => 0, countdownSeconds: 0, hunterReleaseDelayS: 0, ...options,
  });
  for (let i = 1; i <= playerCount; i++) game.addPlayer(`p${i}`, `Player${i}`, '#b6f09c');
  return game;
}

function startPlaying(game, now = 1_000_000) {
  const started = game.start(now);
  assert.equal(started.ok, true);
  game.tick(0.05, now); // countdown(0) -> hiding (or playing when hideSeconds=0)
  assert.ok(['hiding', 'playing'].includes(game.phase));
  game.drainEvents();
  return now;
}

test('roles: exactly one hunter, rest runners; spawns assigned', () => {
  const game = makeGame(4);
  startPlaying(game);
  const roles = [...game.players.values()].map((p) => p.role);
  assert.equal(roles.filter((r) => r === 'hunter').length, 1);
  assert.equal(roles.filter((r) => r === 'runner').length, 3);
  assert.equal(game.players.get('p1').role, 'hunter'); // rng () => 0
});

test('cannot start with fewer than 2 players', () => {
  const game = makeGame(1);
  assert.equal(game.start().ok, false);
});

test('movement is capped at sprint speed even with oversized input', () => {
  const game = makeGame(2);
  const now = startPlaying(game);
  const hunter = game.players.get('p1'); // spawns at 0,0 (street)
  hunter.x = 0; hunter.z = 0;
  game.applyInput('p1', { dx: 99, dz: 99, sprint: true });
  const before = { x: hunter.x, z: hunter.z };
  for (let i = 0; i < 20; i++) game.tick(0.05, now + i * 50); // 1 second
  const moved = Math.hypot(hunter.x - before.x, hunter.z - before.z);
  assert.ok(moved > 0, 'player moved');
  assert.ok(moved <= SPEEDS.hunterSprint + 1e-6, `moved ${moved} <= ${SPEEDS.hunterSprint}`);
});

test('speedForPlayer respects role/crouch/boost', () => {
  assert.equal(speedForPlayer('runner', {}), SPEEDS.walk);
  assert.equal(speedForPlayer('runner', { sprint: true }), SPEEDS.sprint);
  assert.equal(speedForPlayer('hunter', { sprint: true }), SPEEDS.hunterSprint);
  assert.equal(speedForPlayer('hunter', { crouch: true, sprint: true }), SPEEDS.crouch);
  assert.ok(speedForPlayer('runner', { sprint: true, boosted: true }) > SPEEDS.sprint);
});

test('collision stops the player at a building wall', () => {
  const game = makeGame(2);
  const now = startPlaying(game);
  const building = game.city.buildings[0];
  const hunter = game.players.get('p1');
  hunter.x = building.x - building.w / 2 - PLAYER_RADIUS - 2;
  hunter.z = building.z;
  game.applyInput('p1', { dx: 1, dz: 0, sprint: true });
  for (let i = 0; i < 40; i++) game.tick(0.05, now + i * 50); // run east 2s
  const wallX = building.x - building.w / 2 - PLAYER_RADIUS;
  assert.ok(hunter.x <= wallX + 1e-6, `x=${hunter.x} stopped at wall ${wallX}`);
  assert.ok(hunter.x > wallX - 0.5, 'player reached the wall');
});

test('seeker is frozen during hide phase, then seek starts with event', () => {
  const game = makeGame(2, { hunterReleaseDelayS: 8 });
  const now = startPlaying(game);
  const hunter = game.players.get('p1');
  hunter.x = 0; hunter.z = 0;
  game.applyInput('p1', { dx: 1, dz: 0, sprint: true });
  game.tick(0.05, now + 1000);
  assert.equal(game.phase, 'hiding');
  assert.equal(hunter.x, 0, 'seeker cannot move during hide phase');
  // hiders CAN move while hiding
  const hider = game.players.get('p2'); const hx = hider.x;
  game.applyInput('p2', { dx: 1, dz: 0, sprint: true });
  game.tick(0.05, now + 2000);
  assert.notEqual(hider.x, hx, 'hider moves during hide phase');
  game.tick(0.05, now + 8000);
  assert.equal(game.phase, 'playing');
  assert.ok(hunter.x > 0, 'seeker moves after hide phase');
  const events = game.drainEvents();
  assert.ok(events.some((e) => e.type === 'seekStarted'));
});

test('tag: range enforced, caught hider becomes seeker, cooldown enforced', () => {
  const game = makeGame(3);
  const now = startPlaying(game);
  const hunter = game.players.get('p1');
  const runner = game.players.get('p2');
  const runner2 = game.players.get('p3');
  hunter.x = 0; hunter.z = 0;
  runner.x = TAG_RANGE + 5; runner.z = 0;
  assert.equal(game.tryTag('p1', now).ok, false, 'out of range tag fails');
  // Cooldown applies to the missed attempt too.
  runner.x = 1;
  assert.equal(game.tryTag('p1', now + 100).ok, false, 'cooldown blocks immediate retry');
  const hit = game.tryTag('p1', now + TAG_COOLDOWN_MS + 1);
  assert.equal(hit.ok, true);
  assert.equal(hit.targetId, 'p2');
  assert.equal(runner.state, 'alive', 'caught hider stays in the game');
  assert.equal(runner.role, 'hunter', 'caught hider joins the seekers');
  assert.equal(runner.originalRole, 'runner');
  assert.equal(hunter.tags, 1);
  assert.ok(game.drainEvents().some((e) => e.type === 'tag' && e.targetId === 'p2'));
  // Remaining hider cannot tag.
  runner2.x = 0.5; runner2.z = 0;
  assert.equal(game.tryTag('p3', now + TAG_COOLDOWN_MS * 3).ok, false);
  // Converted seeker CAN tag after the grace cooldown.
  runner.x = 0.5; runner.z = 0;
  const converted = game.tryTag('p2', now + TAG_COOLDOWN_MS * 3);
  assert.equal(converted.ok, true, 'converted seeker catches the last hider');
  assert.equal(game.winner, 'hunter');
});

test('extraction locked before unlock time, escapes after', () => {
  assert.equal(isExtractionOpen(EXTRACTION.unlockAtSecondsLeft + 1), false);
  assert.equal(isExtractionOpen(EXTRACTION.unlockAtSecondsLeft), true);

  const game = makeGame(2);
  const now = startPlaying(game);
  const runner = game.players.get('p2');
  const zone = game.city.extractionZones[0];
  runner.x = zone.x; runner.z = zone.z;
  // Plenty of time left: zone is locked.
  game.endsAt = now + (EXTRACTION.unlockAtSecondsLeft + 60) * 1000;
  game.tick(0.05, now);
  assert.equal(runner.state, 'alive');
  // Inside the unlock window: runner escapes and round ends (only runner).
  game.endsAt = now + 60 * 1000;
  game.tick(0.05, now);
  assert.equal(runner.state, 'escaped');
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'runners');
  assert.ok(game.drainEvents().some((e) => e.type === 'escape'));
});

test('win condition: hunter captures all runners', () => {
  const game = makeGame(2);
  const now = startPlaying(game);
  const hunter = game.players.get('p1');
  const runner = game.players.get('p2');
  hunter.x = 0; hunter.z = 0; runner.x = 1; runner.z = 0;
  assert.equal(game.tryTag('p1', now).ok, true);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'hunter');
  const hunterResult = game.results.find((r) => r.id === 'p1');
  assert.equal(hunterResult.outcome, 'win');
  assert.ok(hunterResult.xpGained >= XP.play + XP.tag + XP.win);
});

test('win condition: time out means runners win', () => {
  const game = makeGame(2);
  const now = startPlaying(game);
  game.endsAt = now + 100;
  game.tick(0.05, now + 200);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'runners');
  assert.equal(game.results.find((r) => r.id === 'p2').outcome, 'survived');
});

test('items: decoy pings, boost speeds up, jammer hides, cooldowns apply', () => {
  const game = makeGame(2);
  const now = startPlaying(game);
  const runner = game.players.get('p2');
  runner.x = 0; runner.z = 0; runner.yaw = 0;

  assert.equal(game.useItem('p2', 'decoy', now).ok, true);
  const events = game.drainEvents();
  assert.ok(events.some((e) => e.type === 'decoy'));
  assert.ok(events.some((e) => e.type === 'sound' && e.decoy));
  assert.equal(game.useItem('p2', 'decoy', now + 1000).ok, false, 'decoy cooldown');

  assert.equal(game.useItem('p2', 'boost', now).ok, true);
  assert.ok(runner.boostUntil > now);
  assert.equal(game.useItem('p2', 'jammer', now).ok, true);
  const snap = game.stateSnapshot(now);
  assert.equal(snap.players.find((p) => p.id === 'p2').jammed, true);
  assert.equal(game.useItem('p2', 'nonsense', now).ok, false);
});

test('sprinting emits throttled sound events', () => {
  const game = makeGame(2);
  const now = startPlaying(game);
  const runner = game.players.get('p2');
  runner.x = 0; runner.z = 0;
  game.applyInput('p2', { dx: 1, dz: 0, sprint: true });
  let sounds = 0;
  for (let i = 0; i < 20; i++) { // 1 second of sprinting
    game.tick(0.05, now + i * 50);
    sounds += game.drainEvents().filter((e) => e.type === 'sound').length;
  }
  assert.ok(sounds >= 1 && sounds <= 3, `throttled sound count: ${sounds}`);
});

test('XP computation and levels', () => {
  const escapeXp = computeXp({
    role: 'runner', outcome: 'escaped', survivedSeconds: 100, tags: 0, winner: 'runners',
  });
  assert.equal(escapeXp, XP.play + 100 * XP.survivePerSecond + XP.escape + XP.win);
  const capturedXp = computeXp({
    role: 'runner', outcome: 'captured', survivedSeconds: 30, tags: 0, winner: 'runners',
  });
  assert.equal(capturedXp, XP.play + 30); // no win bonus when captured
  assert.equal(levelForXp(0), 1);
  assert.equal(levelForXp(200), 2);
  assert.equal(levelForXp(12000), 10);
});

test('profiles: persistence, XP/level, achievements, leaderboard, corrupt file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uh-profiles-'));
  const file = path.join(dir, 'profiles.json');
  const store = new ProfileStore(file);
  const profile = store.getOrCreate('<b>Asha</b>', '#ffc857');
  assert.equal(profile.name, 'bAsha/b');
  store.recordResult(profile.name, { outcome: 'escaped', xpGained: 500, tagsInRound: 0 });
  const after = store.get(profile.name);
  assert.equal(after.xp, 500);
  assert.equal(after.level, 3);
  assert.equal(after.stats.escapes, 1);
  assert.ok(after.achievements.includes('first_escape'));

  const { unlocked } = store.recordResult('HunterX', { outcome: 'win', xpGained: 4500, tagsInRound: 3 });
  assert.ok(unlocked.includes('first_tag'));
  assert.ok(unlocked.includes('hat_trick'));
  assert.ok(unlocked.includes('level_5'));

  const board = store.leaderboard(10);
  assert.equal(board[0].name, 'HunterX');
  assert.ok(board[0].xp > board[1].xp);

  // Reload from disk.
  const reloaded = new ProfileStore(file);
  assert.equal(reloaded.get('HunterX').xp, 4500);

  // Corrupt file degrades to an empty store, then recovers on save.
  fs.writeFileSync(file, '{not json!!');
  const recovered = new ProfileStore(file);
  assert.equal(recovered.leaderboard(10).length, 0);
  recovered.getOrCreate('NewPlayer');
  assert.equal(new ProfileStore(file).get('NewPlayer').name, 'NewPlayer');

  fs.rmSync(dir, { recursive: true, force: true });
});
