// Server-authoritative round simulation for one room.
// Pure-ish: no sockets, no timers of its own — the server calls tick(dt, now)
// at TICK_HZ and drains `events` to broadcast. Time is injectable for tests.
import {
  SPEEDS, PLAYER_RADIUS, TAG_RANGE, TAG_COOLDOWN_MS, ROUND_SECONDS,
  HIDE_SECONDS, EXTRACTION, DETECTION, ITEMS, XP, MIN_PLAYERS, MAX_PLAYERS,
} from '../shared/constants.js';
import { generateCity, collide, dist, terrainFactor } from '../shared/city.js';
import { clampInput, sanitizeName, sanitizeColor } from './validation.js';

export const WEATHERS = ['clear', 'rain', 'fog'];
export const TIMES_OF_DAY = ['day', 'dusk', 'night', 'dawn'];
const SOUND_THROTTLE_MS = 600;
const TIME_CYCLE_S = 75;    // time-of-day advances this often
const WEATHER_CYCLE_S = 90; // weather re-rolls this often

/** Movement speed (m/s) for a role/state combination, before boost. */
export function speedForPlayer(role, { sprint = false, crouch = false, boosted = false } = {}) {
  let speed;
  if (crouch) speed = SPEEDS.crouch;
  else if (role === 'hunter') speed = sprint ? SPEEDS.hunterSprint : SPEEDS.hunterWalk;
  else speed = sprint ? SPEEDS.sprint : SPEEDS.walk;
  if (boosted) speed *= ITEMS.boost.factor;
  return speed;
}

export function isExtractionOpen(timeLeftSeconds) {
  return timeLeftSeconds <= EXTRACTION.unlockAtSecondsLeft;
}

/** XP for one player's round, per shared XP constants. */
export function computeXp({ role, outcome, survivedSeconds = 0, tags = 0, winner = null }) {
  let xp = XP.play;
  if (role === 'runner') xp += Math.floor(Math.max(0, survivedSeconds)) * XP.survivePerSecond;
  if (outcome === 'escaped') xp += XP.escape;
  xp += Math.max(0, tags) * XP.tag;
  // Original seeker wins with the seekers; a caught hider (now a seeker)
  // does not get the win bonus, but keeps survive + tag XP.
  const onWinningSide =
    (winner === 'hunter' && role === 'hunter') ||
    (winner === 'runners' && role === 'runner' && outcome !== 'captured');
  if (onWinningSide) xp += XP.win;
  return xp;
}

export function pickWeather(rng = Math.random) {
  return WEATHERS[Math.floor(rng() * WEATHERS.length) % WEATHERS.length];
}
export function pickTimeOfDay(rng = Math.random) {
  return TIMES_OF_DAY[Math.floor(rng() * TIMES_OF_DAY.length) % TIMES_OF_DAY.length];
}

export class GameRoom {
  constructor(options = {}) {
    this.code = options.code ?? null;
    this.rng = options.rng ?? Math.random;
    this.city = options.city ?? generateCity();
    this.roundSeconds = options.roundSeconds ?? ROUND_SECONDS;
    this.countdownSeconds = options.countdownSeconds ?? 3;
    this.hideSeconds = options.hideSeconds ?? options.hunterReleaseDelayS ?? HIDE_SECONDS;

    this.phase = 'lobby'; // lobby | countdown | hiding | playing (seek) | over
    this.players = new Map(); // id -> player
    this.events = []; // drained by the server after each action/tick
    this.weather = 'clear';
    this.timeOfDay = 'day';
    this.winner = null;
    this.endReason = null;
    this.results = null;
    this.startedAt = null;      // when countdown began (ms)
    this.hidingAt = null;       // when hide phase begins (ms)
    this.playingAt = null;      // when seek phase begins (ms)
    this.hunterReleaseAt = null; // == playingAt (legacy name)
    this.endsAt = null;
    this.hunterReleased = false;
    this.extractionAnnounced = false;
    this.elapsedPlayingS = 0;
    this._timeCycleAcc = 0;
    this._weatherCycleAcc = 0;
  }

  // --- Lobby ---------------------------------------------------------------

  addPlayer(id, name, color) {
    if (this.players.has(id)) return { ok: true, player: this.players.get(id) };
    if (this.players.size >= MAX_PLAYERS) return { ok: false, error: 'Room is full' };
    const player = {
      id,
      name: sanitizeName(name),
      color: sanitizeColor(color),
      ready: false,
      role: null, // current role: 'hunter' (seeker) | 'runner' (hider)
      originalRole: null, // role at round start; caught hiders become seekers
      connected: true,
      x: 0, z: 0, yaw: 0,
      state: 'alive', // alive | captured | escaped
      input: clampInput(null),
      crouch: false, sprint: false, flashlight: false,
      tags: 0,
      survivedSeconds: 0,
      lastTagAt: -Infinity,
      lastSoundAt: -Infinity,
      itemReadyAt: { decoy: 0, boost: 0, jammer: 0 },
      boostUntil: 0,
      jamUntil: 0,
      joinedAt: Date.now(),
    };
    this.players.set(id, player);
    return { ok: true, player };
  }

  removePlayer(id) {
    const player = this.players.get(id);
    if (!player) return false;
    this.players.delete(id);
    if (['countdown', 'hiding', 'playing'].includes(this.phase)) {
      const seekersLeft = [...this.players.values()].some((p) => p.role === 'hunter');
      if (!seekersLeft) this.finish('runners', 'hunter_left');
      else this.checkWinConditions();
    }
    return true;
  }

  setConnected(id, connected) {
    const player = this.players.get(id);
    if (player) player.connected = connected === true;
    return player ?? null;
  }

  setReady(id, ready) {
    const player = this.players.get(id);
    if (!player) return null;
    player.ready = ready === true;
    return player;
  }

  get connectedCount() {
    return [...this.players.values()].filter((p) => p.connected).length;
  }

  canStart() {
    if (this.phase === 'countdown' || this.phase === 'playing') {
      return { ok: false, error: 'Round already in progress' };
    }
    if (this.connectedCount < MIN_PLAYERS) {
      return { ok: false, error: `Need at least ${MIN_PLAYERS} players to start (1 seeker + 1 hider)` };
    }
    if (this.connectedCount > MAX_PLAYERS) {
      return { ok: false, error: `Room is capped at ${MAX_PLAYERS} players` };
    }
    return { ok: true };
  }

  /** Assign roles/spawns/weather and enter countdown. */
  start(now = Date.now()) {
    const check = this.canStart();
    if (!check.ok) return check;

    const players = [...this.players.values()];
    const connected = players.filter((p) => p.connected);
    const hunter = connected[Math.floor(this.rng() * connected.length) % connected.length];

    let runnerIndex = 0;
    for (const p of players) {
      p.role = p.id === hunter.id ? 'hunter' : 'runner';
      p.originalRole = p.role;
      p.state = 'alive';
      p.tags = 0;
      p.survivedSeconds = 0;
      p.lastTagAt = -Infinity;
      p.lastSoundAt = -Infinity;
      p.itemReadyAt = { decoy: 0, boost: 0, jammer: 0 };
      p.boostUntil = 0;
      p.jamUntil = 0;
      p.input = clampInput(null);
      p.crouch = p.sprint = p.flashlight = false;
      const spawn = p.role === 'hunter'
        ? this.city.spawns.hunter
        : this.city.spawns.runners[runnerIndex++ % this.city.spawns.runners.length];
      // Resolve any spawn that lands inside a building footprint.
      const safe = collide({ x: spawn.x, z: spawn.z }, PLAYER_RADIUS, this.city.buildings);
      p.x = safe.x;
      p.z = safe.z;
      p.yaw = Math.atan2(-p.x, -p.z); // face city centre
    }

    this.weather = pickWeather(this.rng);
    this.timeOfDay = pickTimeOfDay(this.rng);
    this.winner = null;
    this.endReason = null;
    this.results = null;
    this.hunterReleased = false;
    this.extractionAnnounced = false;
    this.elapsedPlayingS = 0;
    this._timeCycleAcc = 0;
    this._weatherCycleAcc = 0;
    this.startedAt = now;
    this.hidingAt = now + this.countdownSeconds * 1000;
    this.playingAt = this.hidingAt + this.hideSeconds * 1000;
    this.hunterReleaseAt = this.playingAt;
    this.endsAt = this.playingAt + this.roundSeconds * 1000;
    this.phase = 'countdown';
    return { ok: true, hunterId: hunter.id };
  }

  /** Back to lobby for a rematch (players keep their seats). */
  resetToLobby() {
    this.phase = 'lobby';
    this.winner = null;
    this.results = null;
    for (const p of this.players.values()) {
      p.ready = false;
      p.role = null;
      p.originalRole = null;
      p.state = 'alive';
      p.input = clampInput(null);
    }
  }

  // --- Input / actions -------------------------------------------------------

  applyInput(id, rawInput) {
    const player = this.players.get(id);
    if (!player) return null;
    player.input = clampInput(rawInput);
    player.yaw = player.input.yaw;
    player.crouch = player.input.crouch;
    player.sprint = player.input.sprint;
    player.flashlight = player.input.flashlight;
    return player.input;
  }

  isHunterReleased(now = Date.now()) {
    return this.hunterReleased || (this.hunterReleaseAt !== null && now >= this.hunterReleaseAt);
  }

  timeLeftSeconds(now = Date.now()) {
    if (this.endsAt === null) return this.roundSeconds;
    return Math.max(0, (this.endsAt - now) / 1000);
  }

  extractionOpen(now = Date.now()) {
    return this.phase === 'playing' && isExtractionOpen(this.timeLeftSeconds(now));
  }

  /** Hunter tag attempt. Returns {ok, targetId?|error}. */
  tryTag(hunterId, now = Date.now()) {
    const hunter = this.players.get(hunterId);
    if (!hunter) return { ok: false, error: 'Unknown player' };
    if (this.phase !== 'playing') return { ok: false, error: 'Round is not in play' };
    if (hunter.role !== 'hunter') return { ok: false, error: 'Only a seeker can tag' };
    if (!this.isHunterReleased(now)) return { ok: false, error: 'Seeker is still blinded (hide phase)' };
    if (now - hunter.lastTagAt < TAG_COOLDOWN_MS) return { ok: false, error: 'Tag on cooldown' };

    let nearest = null;
    let nearestDist = Infinity;
    for (const p of this.players.values()) {
      if (p.role !== 'runner' || p.state !== 'alive') continue;
      const d = dist(hunter, p);
      if (d <= TAG_RANGE && d < nearestDist) {
        nearest = p;
        nearestDist = d;
      }
    }
    // Cooldown applies to the attempt, hit or miss, so spam is punished.
    hunter.lastTagAt = now;
    if (!nearest) return { ok: false, error: 'No runner in range' };

    // Caught hiders JOIN the seekers (classic hide & seek infection):
    // nobody spectates, the hunt gets harder as hiders fall.
    nearest.state = 'alive';
    nearest.role = 'hunter';
    nearest.caughtAt = now;
    nearest.lastTagAt = now; // brief grace so they cannot insta-tag a teammate
    hunter.tags += 1;
    this.events.push({
      type: 'tag', byId: hunter.id, targetId: nearest.id,
      x: nearest.x, z: nearest.z, converted: true,
      hidersLeft: this.hidersAlive().length,
    });
    this.checkWinConditions();
    return { ok: true, targetId: nearest.id };
  }

  /** Use an item: decoy | boost | jammer. Returns {ok, item|error}. */
  useItem(id, item, now = Date.now()) {
    const player = this.players.get(id);
    if (!player) return { ok: false, error: 'Unknown player' };
    if (!Object.prototype.hasOwnProperty.call(ITEMS, item)) {
      return { ok: false, error: 'Unknown item' };
    }
    if (this.phase !== 'playing' && this.phase !== 'hiding') {
      return { ok: false, error: 'Round is not in play' };
    }
    if (player.state !== 'alive') return { ok: false, error: 'You are out of the round' };
    if (this.phase === 'hiding' && player.role === 'hunter') {
      return { ok: false, error: 'Seeker is blinded during the hide phase' };
    }
    if (now < (player.itemReadyAt[item] ?? 0)) return { ok: false, error: 'Item on cooldown' };

    player.itemReadyAt[item] = now + ITEMS[item].cooldownMs;
    if (item === 'boost') player.boostUntil = now + ITEMS.boost.durationMs;
    if (item === 'jammer') player.jamUntil = now + ITEMS.jammer.durationMs;
    if (item === 'decoy') {
      // Fake sprint-noise ping ~14 m ahead of the player.
      const x = player.x + Math.sin(player.yaw) * 14;
      const z = player.z + Math.cos(player.yaw) * 14;
      const safe = collide({ x, z }, PLAYER_RADIUS, this.city.buildings);
      this.events.push({
        type: 'decoy', byId: player.id, x: safe.x, z: safe.z, radius: DETECTION.soundSprint,
      });
      if (this.phase === 'playing') {
        this.events.push({
          type: 'sound', byId: player.id, x: safe.x, z: safe.z, radius: DETECTION.soundSprint, decoy: true,
        });
      }
    }
    this.events.push({ type: 'item', byId: player.id, item });
    return { ok: true, item };
  }

  // --- Simulation ------------------------------------------------------------

  tick(dtSeconds, now = Date.now()) {
    const dt = Math.max(0, Math.min(0.25, Number(dtSeconds) || 0));

    if (this.phase === 'countdown') {
      if (now >= this.hidingAt) {
        this.phase = this.hideSeconds > 0 ? 'hiding' : 'playing';
        this.events.push({ type: 'hideStarted', hideSeconds: this.hideSeconds });
      } else return;
    }
    if (this.phase === 'hiding' && now >= this.playingAt) {
      this.phase = 'playing';
    }
    if (this.phase !== 'playing' && this.phase !== 'hiding') return;

    if (!this.hunterReleased && now >= this.hunterReleaseAt) {
      this.hunterReleased = true;
      this.events.push({ type: 'seekStarted' });
      this.events.push({ type: 'hunterReleased' }); // legacy alias
    }
    if (this.phase === 'playing') this.elapsedPlayingS += dt;
    if (!this.extractionAnnounced && isExtractionOpen(this.timeLeftSeconds(now))) {
      this.extractionAnnounced = true;
      this.events.push({ type: 'extractionOpen', zones: this.city.extractionZones });
    }

    // Slow weather / time-of-day cycling.
    this._timeCycleAcc += dt;
    if (this._timeCycleAcc >= TIME_CYCLE_S) {
      this._timeCycleAcc = 0;
      const i = TIMES_OF_DAY.indexOf(this.timeOfDay);
      this.timeOfDay = TIMES_OF_DAY[(i + 1) % TIMES_OF_DAY.length];
    }
    this._weatherCycleAcc += dt;
    if (this._weatherCycleAcc >= WEATHER_CYCLE_S) {
      this._weatherCycleAcc = 0;
      this.weather = pickWeather(this.rng);
    }

    for (const p of this.players.values()) {
      if (p.state !== 'alive' || !p.connected) continue;
      if (p.role === 'runner') p.survivedSeconds += dt;

      // Seeker is frozen + blinded during the hide phase.
      const held = this.phase === 'hiding' && p.role === 'hunter';
      const { dx, dz } = p.input;
      if (held || (dx === 0 && dz === 0)) continue;

      const speed = speedForPlayer(p.role, {
        sprint: p.input.sprint,
        crouch: p.input.crouch,
        boosted: now < p.boostUntil,
      }) * terrainFactor(p);
      const next = collide(
        { x: p.x + dx * speed * dt, z: p.z + dz * speed * dt },
        PLAYER_RADIUS,
        this.city.buildings,
      );
      p.x = next.x;
      p.z = next.z;

      // Sprinting is loud: throttled sound ping for the seekers' radar.
      // (No pings during the hide phase — the seeker must not learn positions.)
      if (this.phase === 'playing' && p.input.sprint && now - p.lastSoundAt >= SOUND_THROTTLE_MS) {
        p.lastSoundAt = now;
        this.events.push({
          type: 'sound', byId: p.id, x: p.x, z: p.z, radius: DETECTION.soundSprint,
        });
      }
    }

    // Extraction: alive runners standing in an open zone escape.
    if (this.extractionOpen(now)) {
      for (const p of this.players.values()) {
        if (p.role !== 'runner' || p.state !== 'alive') continue;
        const inZone = this.city.extractionZones.some(
          (zone) => Math.hypot(p.x - zone.x, p.z - zone.z) <= (zone.r ?? EXTRACTION.radius),
        );
        if (inZone) {
          p.state = 'escaped';
          p.input = clampInput(null);
          this.events.push({ type: 'escape', byId: p.id, x: p.x, z: p.z });
        }
      }
    }

    if (this.checkWinConditions()) return;
    if (this.phase === 'playing' && now >= this.endsAt) this.finish('runners', 'time_out');
  }

  /**
   * Hunter wins by capturing every runner; runners win once none are left
   * alive and at least one escaped. Returns true if the round ended.
   */
  /** Hiders still hiding (not caught, not escaped). */
  hidersAlive() {
    return [...this.players.values()].filter(
      (p) => p.originalRole === 'runner' && p.role === 'runner' && p.state === 'alive',
    );
  }

  seekers() {
    return [...this.players.values()].filter((p) => p.role === 'hunter');
  }

  checkWinConditions() {
    if (!['countdown', 'hiding', 'playing'].includes(this.phase)) return false;
    const hiders = [...this.players.values()].filter((p) => p.originalRole === 'runner');
    if (hiders.length === 0) return false;
    if (this.hidersAlive().length > 0) return false;
    // No hiders left hiding: seekers win unless someone escaped.
    if (hiders.some((p) => p.state === 'escaped')) {
      this.finish('runners', 'all_escaped');
    } else {
      this.finish('hunter', 'all_captured');
    }
    return true;
  }

  finish(winner, reason = null) {
    if (this.phase === 'over') return this.results;
    this.phase = 'over';
    this.winner = winner;
    this.endReason = reason;
    this.results = [...this.players.values()].map((p) => {
      const caught = p.originalRole === 'runner' && p.role === 'hunter';
      const outcome = p.originalRole === 'hunter'
        ? (winner === 'hunter' ? 'win' : 'lose')
        : p.state === 'escaped' ? 'escaped'
        : caught ? 'captured'
        : 'survived';
      const xpGained = computeXp({
        role: p.originalRole, outcome,
        survivedSeconds: p.survivedSeconds, tags: p.tags, winner,
      });
      return {
        id: p.id,
        name: p.name,
        role: p.originalRole,
        finalRole: p.role,
        outcome,
        tags: p.tags,
        survivedSeconds: Math.floor(p.survivedSeconds),
        xpGained,
        xp: xpGained,
      };
    });
    return this.results;
  }

  drainEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }

  // --- Snapshots (wire protocol) ----------------------------------------------

  roomState(hostId) {
    return {
      code: this.code,
      hostId,
      phase: this.phase,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        ready: p.ready,
        role: p.role,
        connected: p.connected,
      })),
    };
  }

  hideTimeLeftSeconds(now = Date.now()) {
    if (this.playingAt === null) return this.hideSeconds;
    return Math.max(0, (this.playingAt - now) / 1000);
  }

  stateSnapshot(now = Date.now()) {
    return {
      t: now,
      timeLeft: Math.round(this.timeLeftSeconds(now) * 10) / 10,
      hideTimeLeft: Math.round(this.hideTimeLeftSeconds(now) * 10) / 10,
      hidersLeft: this.hidersAlive().length,
      seekers: this.seekers().length,
      phase: this.phase,
      weather: this.weather,
      timeOfDay: this.timeOfDay,
      extractionOpen: this.extractionOpen(now),
      hunterReleased: this.isHunterReleased(now),
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        x: Math.round(p.x * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        yaw: p.yaw,
        role: p.role,
        originalRole: p.originalRole,
        state: p.state,
        crouch: p.crouch,
        sprint: p.sprint,
        flashlight: p.flashlight,
        jammed: now < p.jamUntil,
      })),
    };
  }
}
