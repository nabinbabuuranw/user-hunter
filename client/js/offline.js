// USER HUNTER — EXTREME · offline game (AI hunter / AI runners) + local profile
import { generateCity, inCamo, dist } from '/shared/city.js';
import {
  AVATAR_COLORS, ITEMS, XP, ACHIEVEMENTS, levelForXp,
  TAG_RANGE, TAG_COOLDOWN_MS, HIDE_SECONDS, EXTRACTION,
} from '/shared/constants.js';
import { createAvatar, animateAvatar, moveEntity } from './player.js';
import { AIHunter, AIRunner, canSee, hearingRange } from './ai.js';

/* ---------------- local profile / leaderboard (localStorage) ---------------- */
const PROFILE_KEY = 'uh_profile', BOARD_KEY = 'uh_leaderboard';
export function loadProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
    if (p && p.name) return { xp: 0, tags: 0, escapes: 0, rounds: 0, survivedRounds: 0, achievements: [], ...p };
  } catch { /* corrupted */ }
  return { name: '', color: AVATAR_COLORS[0], xp: 0, tags: 0, escapes: 0, rounds: 0, survivedRounds: 0, achievements: [] };
}
export function saveProfile(p) { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* ignore */ } }
export function loadLeaderboard() {
  try { return JSON.parse(localStorage.getItem(BOARD_KEY) || '[]'); } catch { return []; }
}
export function recordLeaderboard(rows) {
  const board = loadLeaderboard();
  for (const r of rows) {
    const found = board.find(b => b.name === r.name);
    if (found) { found.xp += r.xp; found.tags += r.tags || 0; found.escapes += r.escapes || 0; found.rounds += 1; found.color = r.color; }
    else board.push({ name: r.name, color: r.color, xp: r.xp, tags: r.tags || 0, escapes: r.escapes || 0, rounds: 1 });
  }
  board.sort((a, b) => b.xp - a.xp);
  const trimmed = board.slice(0, 25);
  try { localStorage.setItem(BOARD_KEY, JSON.stringify(trimmed)); } catch { /* ignore */ }
  return trimmed;
}
/** Apply a finished round to the profile; returns {xpGain, level, unlocked[]}. */
export function applyRoundToProfile(profile, { xpGain, tags, escaped, survived }) {
  const beforeLevel = levelForXp(profile.xp);
  profile.xp += xpGain; profile.tags += tags; profile.rounds += 1;
  if (escaped) profile.escapes += 1;
  if (survived) profile.survivedRounds += 1;
  const unlocked = [];
  const grant = id => {
    if (!profile.achievements.includes(id)) {
      profile.achievements.push(id);
      unlocked.push(ACHIEVEMENTS.find(a => a.id === id));
    }
  };
  if (escaped) grant('first_escape');
  if (tags >= 1) grant('first_tag');
  if (tags >= 3) grant('hat_trick');
  if (profile.survivedRounds >= 10) grant('survivor_10');
  if (levelForXp(profile.xp) >= 5) grant('level_5');
  saveProfile(profile);
  return { xpGain, level: levelForXp(profile.xp), leveledUp: levelForXp(profile.xp) > beforeLevel, unlocked };
}

const AI_NAMES = ['VIPER', 'ORCA', 'JUNIPER', 'STATIC', 'MOTH', 'CINDER', 'FABLE', 'RIDGE', 'ONYX'];
const WEATHERS = ['clear', 'clear', 'rain', 'fog'];

/**
 * Full offline round. ctx: {cityScene, hud, audio, weather, input, chaseCam,
 * footprints, profile, settings, onGameOver, onPauseRequest}
 */
export class OfflineGame {
  constructor(ctx) { this.ctx = ctx; this.running = false; this.paused = false; }
  start(mode) { // 'runner' | 'hunter'
    this.stop();
    const { cityScene, weather, hud, settings, profile } = this.ctx;
    this.mode = mode;
    this.city = cityScene.city || generateCity();
    this.roundSeconds = settings.roundSeconds || 360;
    this.hideSeconds = HIDE_SECONDS;
    this.timeLeft = this.roundSeconds;
    this.elapsed = 0; this.now = 0;
    this.hunterReleased = false; this.extractionOpen = false; this.over = false;
    this.extractionUnlockLeft = Math.min(EXTRACTION.unlockAtSecondsLeft, this.roundSeconds * 0.4);
    if (settings.randomWeather) {
      weather.setWeather(WEATHERS[Math.floor(Math.random() * WEATHERS.length)]);
      weather.setTimeOfDay([0.38, 0.5, 0.66, 0.85, 0.05][Math.floor(Math.random() * 5)]);
    } else { weather.setWeather('clear'); weather.setTimeOfDay(0.42); }
    cityScene.setExtractionZones(this.city.extractionZones);
    cityScene.setExtractionOpen(false);
    this.ctx.footprints.clear();

    const runnerCount = 6;
    this.entities = [];
    const mk = (id, name, color, role, spawn, isLocal) => {
      const e = {
        id, name, color, role, originalRole: role, state: 'alive', x: spawn.x, z: spawn.z, yaw: Math.random() * 6.28,
        crouch: false, sprint: false, flashlight: false, jammed: false,
        vx: 0, vz: 0, tags: 0, survived: 0, isLocal: !!isLocal, lockYaw: !!isLocal,
        boostUntil: 0, jamUntil: 0, cooldowns: { decoy: 0, boost: 0, jammer: 0 }, stepAcc: 0, printAcc: 0,
      };
      e.mesh = createAvatar(e, { isLocal });
      cityScene.scene.add(e.mesh);
      this.entities.push(e);
      return e;
    };
    const spawns = [...this.city.spawns.runners].sort(() => Math.random() - 0.5);
    if (mode === 'runner') {
      this.player = mk('you', profile.name, profile.color, 'runner', spawns[0], true);
      this.hunter = mk('ai-hunter', 'HUNTER', '#ff5d5d', 'hunter', this.city.spawns.hunter, false);
      for (let i = 0; i < runnerCount - 1; i++)
        mk('ai-' + i, AI_NAMES[i], AVATAR_COLORS[(i + 2) % AVATAR_COLORS.length], 'runner', spawns[i + 1], false);
    } else {
      this.player = mk('you', profile.name, profile.color, 'hunter', this.city.spawns.hunter, true);
      this.hunter = this.player;
      for (let i = 0; i < runnerCount; i++)
        mk('ai-' + i, AI_NAMES[i], AVATAR_COLORS[(i + 1) % AVATAR_COLORS.length], 'runner', spawns[i], false);
    }
    this.runners = this.entities.filter(e => e.role === 'runner');
    this.hunterBrain = mode === 'runner' ? new AIHunter(this.hunter, this.city, settings.difficulty) : null;
    this.hunterBrains = new Map(); // converted AI hiders -> seeker brains
    if (this.hunterBrain) this.hunterBrains.set(this.hunter.id, this.hunterBrain);
    this.runnerBrains = new Map();
    for (const r of this.runners) if (!r.isLocal) this.runnerBrains.set(r.id, new AIRunner(r, this.city, settings.difficulty));

    this.stamina = 1; this.tagReadyAt = 0; this.detection = 0;
    this.hunterRevealUntil = 0; this.selectedItem = 'decoy';
    this.ctx.input.camYaw = Math.atan2(-this.player.x, -this.player.z);
    this.ctx.input.flashlight = false; this.ctx.input.crouchToggle = false; this.ctx.input.touch = { sprint: false, crouch: false, flashlight: false };
    this.ctx.chaseCam.snap(this.player, this.ctx.input.camYaw);
    hud.setRole(this.player.role);
    hud.show();
    hud.banner(mode === 'hunter' ? '👁 YOU ARE THE SEEKER' : '🙈 YOU ARE A HIDER', 2600);
    hud.feed(mode === 'hunter'
      ? `Hide phase: you are blinded for ${this.hideSeconds}s. Then find everyone!`
      : `Hide phase ${this.hideSeconds}s — run anywhere and hide! Seeker is blinded.`, 'amber');
    this.running = true; this.paused = false;
    this._last = performance.now();
    this._raf = requestAnimationFrame(t => this._frame(t));
  }
  setPaused(p) {
    this.paused = p;
    if (!p && this.running) { this._last = performance.now(); }
  }
  stop() {
    this.running = false;
    document.getElementById('blind-overlay')?.classList.add('hidden');
    if (this._raf) cancelAnimationFrame(this._raf);
    if (this.entities) for (const e of this.entities) {
      this.ctx.cityScene.scene.remove(e.mesh);
      e.mesh.traverse(o => { o.geometry?.dispose?.(); if (o.material?.map) o.material.map.dispose(); o.material?.dispose?.(); });
    }
    this.entities = [];
  }
  _frame(t) {
    if (!this.running) return;
    this._raf = requestAnimationFrame(tt => this._frame(tt));
    let dt = Math.min(0.05, (t - this._last) / 1000); this._last = t;
    if (this.paused || this.over) { this.ctx.cityScene.render(); return; }
    this._update(dt);
    this.ctx.cityScene.update(dt);
    this.ctx.cityScene.render();
  }
  _update(dt) {
    const { hud, audio, weather, input, chaseCam, cityScene, footprints } = this.ctx;
    this.now += dt; this.elapsed += dt; if (this.hunterReleased) this.timeLeft -= dt;
    const now = this.now, p = this.player;

    if (!this.hunterReleased && this.elapsed >= this.hideSeconds) {
      this.hunterReleased = true;
      for (const b of this.hunterBrains.values()) b.released = true;
      hud.banner(p.role === 'hunter' ? '👁 SEEK! FIND THE HIDERS' : '⚠ SEEKER IS COMING', 2200);
      audio.hunterReleased();
      hud.feed('Hide phase over — the seeker is loose!', 'danger');
    }
    if (!this.extractionOpen && this.timeLeft <= this.extractionUnlockLeft) {
      this.extractionOpen = true;
      cityScene.setExtractionOpen(true);
      hud.banner('🟢 EXTRACTION OPEN', 2600); audio.extractionOpen();
      hud.feed('Extraction rings are live — runners, move!', 'amber');
    }

    // ---- local player ----
    const inp = input.sample();
    for (const a of input.drainActions()) this._action(a);
    const exhausted = this.stamina <= 0.02;
    p.sprint = inp.sprint && inp.moving && !exhausted;
    p.crouch = inp.crouch; p.flashlight = inp.flashlight; p.yaw = inp.yaw;
    if (p.sprint) this.stamina = Math.max(0, this.stamina - dt * 0.22);
    else this.stamina = Math.min(1, this.stamina + dt * (inp.moving ? 0.11 : 0.2));
    const frozen = p.role === 'hunter' && !this.hunterReleased;
    const boostF = now < p.boostUntil ? ITEMS.boost.factor : 1;
    let pSpeed = 0;
    if (!frozen && p.state === 'alive') pSpeed = moveEntity(p, inp.dx, inp.dz, dt, this.city.buildings, boostF);
    p.vx = inp.dx * pSpeed; p.vz = inp.dz * pSpeed;
    this._locomotionFx(p, pSpeed, dt, true);

    // ---- AI ----
    const seekers = this.entities.filter(e => e.role === 'hunter' && e.state === 'alive');
    const nearestSeeker = seekers.length
      ? seekers.reduce((a, b) => (dist(p, a) < dist(p, b) ? a : b)) : this.hunter;
    const ctxAI = {
      city: this.city,
      runners: this.runners.filter(r => r.role === 'runner'),
      hunter: nearestSeeker, seekers,
      hunterReleased: this.hunterReleased, visionRange: weather.visionRange(),
      footprints: footprints.trail, now, survivalTime: Math.max(0, this.elapsed - this.hideSeconds),
      extractionOpen: this.extractionOpen, extractionZones: this.city.extractionZones,
      onBoost: e => hud.feed(`${e.name} used a speed boost`),
    };
    let hunterInfo = { awareness: 0, targetId: null };
    for (const [id, brain] of this.hunterBrains) {
      const seeker = this.entities.find(e => e.id === id);
      if (!seeker || seeker.isLocal) continue;
      const info = brain.update(dt, ctxAI);
      if (seeker === nearestSeeker) hunterInfo = info;
      this._locomotionFx(seeker, brain.speed, dt, false);
      if (seeker.sprint && dist(seeker, p) < 34) this.hunterRevealUntil = now + 1.2;
      // AI seekers catch hiders on contact
      if (this.hunterReleased && now >= (seeker._tagAt || 0)) {
        const prey = this.runners.find(r => r.role === 'runner' && r.state === 'alive' && dist(seeker, r) <= TAG_RANGE);
        if (prey) { seeker._tagAt = now + TAG_COOLDOWN_MS / 1000; this._tagRunner(seeker, prey); }
      }
    }
    for (const [id, brain] of [...this.runnerBrains]) {
      const r = this.entities.find(e => e.id === id);
      if (!r || r.role !== 'runner') continue;
      const px = r.x, pz = r.z;
      brain.update(dt, ctxAI);
      r.vx = dt > 0 ? (r.x - px) / dt : 0; r.vz = dt > 0 ? (r.z - pz) / dt : 0;
      this._locomotionFx(r, brain.speed, dt, false);
    }
    // player-hunter proximity reveal for radar/sound
    if (p.role === 'runner' && this.hunterReleased) {
      const dH = dist(p, nearestSeeker);
      audio.heartbeat(dt, Math.max(0, 1 - dH / 26));
      this.detection = hunterInfo.targetId === 'you' ? hunterInfo.awareness
        : Math.max(0, this.detection - dt * 0.4);
      if (nearestSeeker.sprint && dH < 38) {
        hud.soundCue(nearestSeeker.x - p.x, nearestSeeker.z - p.z, input.camYaw, 'SEEKER SPRINTING');
      }
    } else if (p.role === 'hunter') {
      // detection meter = closest runner visibility / sound
      let best = 0;
      for (const r of this.runners) {
        if (r.state !== 'alive' || r.role !== 'runner') continue;
        const v = canSee(p, r, ctxAI, 1);
        if (v.seen) best = Math.max(best, 1 - v.d / Math.max(1, v.range));
        else if (dist(p, r) < hearingRange(r) && r.sprint) {
          best = Math.max(best, 0.45);
          hud.soundCue(r.x - p.x, r.z - p.z, input.camYaw, 'HIDER SPRINTING');
          if (!r.jammed) hud.ping(r.x, r.z, 'sound');
        }
      }
      this.detection += (best - this.detection) * Math.min(1, dt * 5);
    }

    // ---- extraction / survival / jam timers ----
    for (const e of this.entities) {
      e.jammed = now < e.jamUntil;
      if (e.role === 'runner' && e.state === 'alive') {
        if (this.hunterReleased) e.survived += dt;
        if (this.extractionOpen && this.city.extractionZones.some(z => dist(e, z) <= z.r))
          this._escape(e);
      }
    }
    footprints.update(now);
    // spectate nearest living teammate after being tagged
    const camTarget = p.state === 'alive' ? p
      : this.runners.filter(r => r.state === 'alive' && r.role === 'runner')
          .sort((a, b) => dist(p, a) - dist(p, b))[0] || p;
    weather.update(dt, camTarget);
    weather.followSun({ x: camTarget.x, y: 0, z: camTarget.z });
    chaseCam.update(dt, camTarget, input.camYaw, input.camPitch, this.city.buildings);
    for (const e of this.entities) animateAvatar(e, dt, e.isLocal ? pSpeed : (this._speedOf(e)));

    // ---- HUD ----
    const alive = this.runners.filter(r => r.state === 'alive' && r.role === 'runner').length;
    const phaseText = !this.hunterReleased
      ? (p.role === 'hunter' ? `🙈 BLINDED — SEEK IN ${Math.ceil(this.hideSeconds - this.elapsed)}s`
                             : `🙈 HIDE! SEEKER IN ${Math.ceil(this.hideSeconds - this.elapsed)}s`)
      : this.extractionOpen ? 'EXTRACTION OPEN' : `HIDERS LEFT ${alive} · EXTRACTION IN ${Math.max(0, Math.ceil(this.timeLeft - this.extractionUnlockLeft))}s`;
    const blind = document.getElementById('blind-overlay');
    if (blind) {
      const showBlind = !this.hunterReleased && p.role === 'hunter';
      blind.classList.toggle('hidden', !showBlind);
      if (showBlind) document.getElementById('blind-count').textContent =
        String(Math.max(0, Math.ceil(this.hideSeconds - this.elapsed)));
    }
    hud.update({
      timeLeft: this.hunterReleased ? this.timeLeft : Math.max(0, this.hideSeconds - this.elapsed),
      phaseText, aliveCount: alive,
      stamina: this.stamina,
      tagReady: p.role === 'hunter' ? 1 - Math.max(0, this.tagReadyAt - now) / (TAG_COOLDOWN_MS / 1000) : (this.extractionOpen ? 1 : 0.35),
      detection: this.detection,
      inCamo: inCamo(p, this.city.camoZones), jammed: p.jammed,
      boosted: now < p.boostUntil, weatherLabel: weather.label,
      cooldowns: Object.fromEntries(Object.entries(p.cooldowns).map(([k, until]) => [k, Math.max(0, (until - now) * 1000)])),
    });
    const radarEntities = this.entities.filter(e => {
      if (e.isLocal || e.state === 'escaped') return false;
      if (e.role === 'hunter') {
        // fellow seekers always show; enemy seeker only when revealed by noise
        return p.role === 'hunter' || (now < this.hunterRevealUntil && !p.jammed);
      }
      // hiders: teammates see each other; seekers only via sight/sprint noise
      return p.role === 'hunter'
        ? (canSee(p, e, ctxAI, 1).seen || (e.sprint && dist(p, e) < 42 && !e.jammed))
        : true;
    });
    hud.drawRadar({
      player: p, camYaw: input.camYaw, entities: radarEntities,
      extraction: this.city.extractionZones, extractionOpen: this.extractionOpen, jammed: p.jammed,
    });

    // ---- end conditions ----
    const anyAlive = this.runners.some(r => r.state === 'alive' && r.role === 'runner');
    if (!anyAlive) this._finish(this.runners.some(r => r.state === 'escaped') ? 'runners' : 'hunter');
    else if (this.hunterReleased && this.timeLeft <= 0) this._finish('runners'); // survived the clock
  }
  _speedOf(e) {
    return this.hunterBrains.get(e.id)?.speed ?? this.runnerBrains.get(e.id)?.speed ?? 0;
  }
  _locomotionFx(e, speed, dt, isLocal) {
    if (e.state !== 'alive' || speed < 0.6) return;
    e.stepAcc += speed * dt; e.printAcc += speed * dt;
    const stride = e.sprint ? 2.6 : 1.9;
    if (e.stepAcc >= stride) {
      e.stepAcc = 0;
      if (isLocal) this.ctx.audio.footstep(e.sprint ? 'sprint' : e.crouch ? 'crouch' : 'walk');
      else if (dist(e, this.player) < 26) this.ctx.audio.footstep(e.sprint ? 'sprint' : 'walk');
      // sprinting AI pings the player's radar (unless jammed)
      if (!isLocal && e.sprint && !e.jammed && dist(e, this.player) < 44)
        this.ctx.hud.ping(e.x, e.z, 'sound');
      if (e.role === 'hunter' && e.sprint) this.hunterRevealUntil = this.now + 1.4;
    }
    if (e.printAcc >= 1.35 && e.role === 'runner') {
      e.printAcc = 0;
      this.ctx.footprints.add(e.x, e.z, e.yaw, this.now, { crouch: e.crouch, owner: e.id });
    }
  }
  _action(a) {
    const { hud, audio } = this.ctx, p = this.player, now = this.now;
    if (a === 'pause') { this.ctx.onPauseRequest?.(); return; }
    if (a === 'cycle-item') {
      // ITEM button: tap to cycle selection, tap again quickly to use it.
      if (now - (this._itemTapAt || -9) < 1.4) { this._itemTapAt = -9; this._useItem(this.selectedItem); return; }
      const order = ['decoy', 'boost', 'jammer'];
      this.selectedItem = order[(order.indexOf(this.selectedItem) + 1) % order.length];
      this._itemTapAt = now;
      hud.feed(`Item: ${ITEMS[this.selectedItem].label} — tap ITEM again to use`, 'amber');
      return;
    }
    if (a === 'tag') {
      if (p.role !== 'hunter') { hud.feed('Only seekers can catch. Hide or reach extraction!', 'amber'); return; }
      if (!this.hunterReleased) { hud.feed('Still blinded — hide phase…', 'amber'); return; }
      if (now < this.tagReadyAt) return;
      this.tagReadyAt = now + TAG_COOLDOWN_MS / 1000;
      let best = null, bd = TAG_RANGE;
      for (const r of this.runners) if (r.state === 'alive' && r.role === 'runner' && dist(p, r) <= bd) { bd = dist(p, r); best = r; }
      if (best) this._tagRunner(p, best);
      else { audio.click(); hud.feed('No hider in catch range', 'amber'); }
      return;
    }
    if (ITEMS[a]) this._useItem(a);
  }
  _useItem(item) {
    const { hud, audio } = this.ctx, p = this.player, now = this.now;
    if (p.state !== 'alive' || now < p.cooldowns[item]) {
      if (now < p.cooldowns[item]) hud.feed(`${ITEMS[item].label} recharging…`, 'amber');
      return;
    }
    p.cooldowns[item] = now + ITEMS[item].cooldownMs / 1000;
    if (item === 'boost') { p.boostUntil = now + ITEMS.boost.durationMs / 1000; audio.item(); hud.feed('⚡ Speed boost!'); }
    if (item === 'jammer') {
      p.jamUntil = now + ITEMS.jammer.durationMs / 1000; audio.jammer();
      hud.feed('📡 Jammer active — radar & senses dulled');
      for (const b of this.hunterBrains.values()) b.awareness *= 0.35;
    }
    if (item === 'decoy') {
      const dx = p.x + Math.sin(p.yaw) * 16, dz = p.z + Math.cos(p.yaw) * 16;
      audio.decoy(); hud.ping(dx, dz, 'decoy');
      hud.feed('🔊 Decoy thrown');
      for (const b of this.hunterBrains.values()) b.hear(dx, dz, 0.95, now);
    }
  }
  _tagRunner(hunter, runner) {
    // Caught hiders JOIN the seekers — nobody spectates.
    runner.role = 'hunter';
    runner.state = 'alive';
    runner.crouch = false;
    hunter.tags++;
    const { hud, audio, cityScene, settings } = this.ctx;
    hud.ping(runner.x, runner.z, 'tag');
    // rebuild avatar with seeker styling
    cityScene.scene.remove(runner.mesh);
    runner.mesh = createAvatar(runner, { isLocal: runner.isLocal });
    cityScene.scene.add(runner.mesh);
    this.runnerBrains.delete(runner.id);
    if (!runner.isLocal) {
      const brain = new AIHunter(runner, this.city, settings.difficulty);
      brain.released = this.hunterReleased;
      this.hunterBrains.set(runner.id, brain);
    }
    const left = this.runners.filter(r => r.state === 'alive' && r.role === 'runner').length;
    if (runner.isLocal) {
      audio.tagged(); hud.setRole('hunter');
      hud.banner('👁 CAUGHT! NOW YOU SEEK', 3000);
      document.getElementById('damage-flash').style.opacity = 1;
      setTimeout(() => document.getElementById('damage-flash').style.opacity = 0, 350);
      hud.feed(`You joined the seekers — ${left} hider(s) left. Catch them!`, 'danger');
    } else if (hunter.isLocal) {
      audio.tag(); hud.banner(`👁 CAUGHT ${runner.name}`, 1800);
      this.ctx.chaseCam.shake = 0.35;
      hud.feed(`${runner.name} is now a seeker. ${left} hider(s) left.`);
    } else {
      audio.tag();
      hud.feed(`👁 ${runner.name} was caught and joined the seekers! ${left} left.`, 'danger');
    }
  }
  _escape(runner) {
    runner.state = 'escaped';
    const { hud, audio } = this.ctx;
    if (runner.isLocal) { audio.escape(); hud.banner('🟢 YOU ESCAPED!', 3000); }
    else hud.feed(`🟢 ${runner.name} escaped!`);
  }
  _finish(winner) {
    if (this.over) return;
    this.over = true;
    const p = this.player;
    const playerWon = winner === 'hunter'
      ? p.role === 'hunter'
      : p.originalRole === 'runner' && p.role === 'runner';
    const results = this.entities.map(e => {
      const caught = e.originalRole === 'runner' && e.role === 'hunter';
      let xp = XP.play;
      if (e.originalRole === 'runner') xp += Math.floor(e.survived) * XP.survivePerSecond;
      if (e.state === 'escaped') xp += XP.escape;
      xp += e.tags * XP.tag;
      if (winner === 'hunter' && e.originalRole === 'hunter') xp += XP.win;
      if (winner === 'runners' && e.originalRole === 'runner' && !caught) xp += XP.win;
      return {
        id: e.id, name: e.name, color: e.color, role: e.originalRole,
        outcome: e.originalRole === 'hunter' ? (winner === 'hunter' ? 'Won — all caught' : 'Hiders escaped')
          : e.state === 'escaped' ? 'Escaped' : caught ? 'Caught → Seeker' : 'Survived',
        xp, tags: e.tags, escapes: e.state === 'escaped' ? 1 : 0, isLocal: e.isLocal,
      };
    }).sort((a, b) => b.xp - a.xp);
    const mine = results.find(r => r.isLocal);
    const profileResult = applyRoundToProfile(this.ctx.profile, {
      xpGain: mine.xp, tags: p.tags,
      escaped: p.state === 'escaped',
      survived: p.originalRole === 'runner' && p.role === 'runner',
    });
    recordLeaderboard(results);
    if (playerWon) this.ctx.audio.win(); else this.ctx.audio.lose();
    setTimeout(() => {
      this.stop();
      this.ctx.onGameOver?.({
        winner, playerWon, results, profileResult, mode: this.mode,
        title: p.state === 'escaped' ? 'YOU ESCAPED' : playerWon ? 'VICTORY' : 'DEFEAT',
        sub: winner === 'hunter' ? 'The seekers caught every hider.' : 'The hiders outlasted the seekers.',
      });
    }, 1600);
  }
}
