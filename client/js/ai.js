// USER HUNTER — EXTREME · AI hunter + AI runners
// Steering + collision slide, with A* over a coarse street grid for long routes,
// stuck detection with detours, vision/hearing/footprint senses, adaptive difficulty.
import { collide, inCamo, dist, hasLineOfSight } from '/shared/city.js';
import { WORLD, DETECTION, PLAYER_RADIUS } from '/shared/constants.js';
import { moveEntity } from './player.js';

export const DIFFICULTY = {
  easy: { speed: 0.86, sense: 0.78, reaction: 0.7 },
  normal: { speed: 1.0, sense: 1.0, reaction: 1.0 },
  hard: { speed: 1.09, sense: 1.18, reaction: 1.3 },
  extreme: { speed: 1.18, sense: 1.38, reaction: 1.65 },
};

/* ---------------- A* on a 4m grid (blocked = inside a building) ---------------- */
const CELL = 6, GRID = Math.ceil(WORLD.size / CELL); // 6m cells keep A* fast on the 720m world
let _blocked = null, _blockedFor = null;
function blockedGrid(buildings) {
  if (_blockedFor === buildings) return _blocked;
  _blocked = new Uint8Array(GRID * GRID);
  for (let gx = 0; gx < GRID; gx++) for (let gz = 0; gz < GRID; gz++) {
    const x = -WORLD.half + gx * CELL + CELL / 2, z = -WORLD.half + gz * CELL + CELL / 2;
    for (const b of buildings)
      if (Math.abs(x - b.x) < b.w / 2 + 0.9 && Math.abs(z - b.z) < b.d / 2 + 0.9) { _blocked[gz * GRID + gx] = 1; break; }
  }
  _blockedFor = buildings;
  return _blocked;
}
const toCell = v => Math.max(0, Math.min(GRID - 1, Math.floor((v + WORLD.half) / CELL)));
const cellCentre = c => -WORLD.half + c * CELL + CELL / 2;

function nearestFree(blocked, cx, cz) {
  if (!blocked[cz * GRID + cx]) return [cx, cz];
  for (let r = 1; r < 14; r++)
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= GRID || z >= GRID) continue;
      if (!blocked[z * GRID + x]) return [x, z];
    }
  return [cx, cz];
}
export function findPath(from, to, buildings) {
  const blocked = blockedGrid(buildings);
  const [sx, sz] = nearestFree(blocked, toCell(from.x), toCell(from.z));
  const [tx, tz] = nearestFree(blocked, toCell(to.x), toCell(to.z));
  if (sx === tx && sz === tz) return [{ x: to.x, z: to.z }];
  const open = [{ x: sx, z: sz, g: 0, f: 0, p: null }];
  const seen = new Map([[sz * GRID + sx, open[0]]]);
  const h = (x, z) => Math.abs(x - tx) + Math.abs(z - tz);
  let guard = 0, goal = null;
  while (open.length && guard++ < 12000) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    if (cur.x === tx && cur.z === tz) { goal = cur; break; }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = cur.x + dx, nz = cur.z + dz;
      if (nx < 0 || nz < 0 || nx >= GRID || nz >= GRID || blocked[nz * GRID + nx]) continue;
      const g = cur.g + (dx && dz ? 1.41 : 1);
      const key = nz * GRID + nx, prev = seen.get(key);
      if (prev && prev.g <= g) continue;
      const node = { x: nx, z: nz, g, f: g + h(nx, nz), p: cur };
      seen.set(key, node); open.push(node);
    }
  }
  if (!goal) return null;
  const pts = [];
  for (let n = goal; n; n = n.p) pts.push({ x: cellCentre(n.x), z: cellCentre(n.z) });
  pts.reverse(); pts.push({ x: to.x, z: to.z });
  // simplify: skip points with clear line of sight
  const out = []; let anchor = { x: from.x, z: from.z };
  for (let i = 0; i < pts.length; i++) {
    if (i === pts.length - 1 || !hasLineOfSight(anchor, pts[i + 1], buildings)) { out.push(pts[i]); anchor = pts[i]; }
  }
  return out;
}

/** Shared locomotion: follow path/steering, slide on collision, unstick. */
class Brain {
  constructor(entity, city) {
    this.e = entity; this.city = city;
    this.path = null; this.pathTarget = null; this.repathAt = 0;
    this.stuckT = 0; this.lastPos = { x: entity.x, z: entity.z }; this.detour = null; this.detourUntil = 0;
    this.speed = 0;
  }
  /** Move toward target; uses A* when far or LOS blocked. Returns distance left. */
  goTo(target, dt, now, boost = 1) {
    const e = this.e, d = dist(e, target);
    if (d < 0.6) { this.speed = 0; return d; }
    let steer = target;
    const needPath = d > 14 || !hasLineOfSight(e, target, this.city.buildings);
    if (needPath) {
      const stale = !this.pathTarget || dist(this.pathTarget, target) > 9;
      if ((stale || !this.path?.length) && now >= this.repathAt) {
        this.path = findPath(e, target, this.city.buildings);
        this.pathTarget = { ...target };
        this.repathAt = now + 0.9;
      }
      while (this.path?.length && dist(e, this.path[0]) < 2.2) this.path.shift();
      if (this.path?.length) steer = this.path[0];
    } else this.path = null;
    if (this.detour && now < this.detourUntil) steer = this.detour;
    // obstacle avoidance: probe ahead, veer if blocked
    let dx = steer.x - e.x, dz = steer.z - e.z;
    const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
    const probe = collide({ x: e.x + dx * 2.4, z: e.z + dz * 2.4 }, PLAYER_RADIUS, this.city.buildings);
    if (Math.hypot(probe.x - (e.x + dx * 2.4), probe.z - (e.z + dz * 2.4)) > 0.35) {
      const side = this._veerSide || (this._veerSide = Math.random() < 0.5 ? 1 : -1);
      const px = -dz * side, pz = dx * side;
      dx = dx * 0.45 + px * 0.9; dz = dz * 0.45 + pz * 0.9;
    } else this._veerSide = 0;
    this.speed = moveEntity(e, dx, dz, dt, this.city.buildings, boost);
    this._unstick(dt, now);
    return d;
  }
  _unstick(dt, now) {
    this.stuckT += dt;
    if (this.stuckT < 1.4) return;
    const moved = Math.hypot(this.e.x - this.lastPos.x, this.e.z - this.lastPos.z);
    this.lastPos = { x: this.e.x, z: this.e.z }; this.stuckT = 0;
    if (moved < 0.5 && this.speed >= 0) {
      // pick a detour toward the nearest street intersection-ish point
      const a = Math.random() * Math.PI * 2;
      const cand = { x: this.e.x + Math.cos(a) * 13, z: this.e.z + Math.sin(a) * 13 };
      const fixed = collide(cand, PLAYER_RADIUS + 0.4, this.city.buildings);
      this.detour = fixed; this.detourUntil = now + 2.2; this.path = null; this.repathAt = 0;
    }
  }
  stop() { this.speed = 0; }
}

/* ---------------- senses ---------------- */
export function visionRangeFor(hunter, target, ctx) {
  let r = ctx.visionRange; // weather/time base from WeatherSystem
  if (inCamo(target, ctx.city.camoZones)) r *= DETECTION.camoFactor;
  if (target.crouch) r *= DETECTION.crouchFactor;
  if (target.flashlight) r *= DETECTION.flashlightFactor;
  if (target.jammed) r *= 0.45;
  return r;
}
export function canSee(hunter, target, ctx, senseScale = 1) {
  const d = dist(hunter, target);
  const range = visionRangeFor(hunter, target, ctx) * senseScale;
  if (d > range) return { seen: false, d, range };
  if (d > 4.5) { // field of view ~115°
    const toT = Math.atan2(target.x - hunter.x, target.z - hunter.z);
    let diff = Math.abs(toT - (hunter.yaw || 0)) % (Math.PI * 2);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    if (diff > 1.0) return { seen: false, d, range };
  }
  if (!hasLineOfSight(hunter, target, ctx.city.buildings)) return { seen: false, d, range };
  return { seen: true, d, range };
}
export function hearingRange(target) {
  if (target.crouch) return DETECTION.soundCrouch;
  if (target.sprint) return DETECTION.soundSprint;
  return DETECTION.soundWalk;
}

/* ---------------- AI HUNTER ---------------- */
export class AIHunter extends Brain {
  constructor(entity, city, difficulty = 'normal') {
    super(entity, city);
    this.diff = DIFFICULTY[difficulty] || DIFFICULTY.normal;
    this.state = 'patrol';            // patrol | search | chase
    this.awareness = 0;               // 0..1 toward current target
    this.target = null; this.lastSeen = null; this.lastSeenAt = -99;
    this.investigate = null;          // sound / decoy / footprint point
    this.patrolPoint = null; this.searchUntil = 0; this.scanPhase = 0;
    this.released = false;
  }
  /** External stimulus: a sound ping at (x,z) with strength 0..1. */
  hear(x, z, strength, now) {
    if (this.state === 'chase' && strength < 0.9) return;
    this.investigate = { x, z, at: now, strength };
    if (this.state === 'patrol') this.state = 'search';
    this.searchUntil = Math.max(this.searchUntil, now + 6 + strength * 6);
    this.path = null; this.repathAt = 0;
  }
  /**
   * ctx: {city, runners[], visionRange, footprints[], now, survivalTime, extractionOpen}
   * Returns {awareness, targetId} for the detection meter.
   */
  update(dt, ctx) {
    const e = this.e, now = ctx.now;
    if (!this.released) { this.stop(); return { awareness: 0, targetId: null }; }
    // adaptive difficulty: hunter sharpens the longer runners survive
    const adapt = 1 + Math.min(0.32, ctx.survivalTime / 750);
    const sense = this.diff.sense * adapt;
    const speedBoost = this.diff.speed * (1 + Math.min(0.14, ctx.survivalTime / 1400));

    // --- perception ---
    let best = null, bestScore = -1;
    for (const r of ctx.runners) {
      if (r.state !== 'alive') continue;
      const v = canSee(e, r, ctx, sense);
      if (v.seen) {
        const score = 1 - v.d / Math.max(1, v.range);
        if (score > bestScore) { bestScore = score; best = { r, d: v.d, range: v.range }; }
      }
    }
    if (best) {
      const rate = (0.55 + bestScore * 1.5) * this.diff.reaction;
      this.awareness = Math.min(1, this.awareness + dt * rate);
      this.target = best.r; this.lastSeen = { x: best.r.x, z: best.r.z }; this.lastSeenAt = now;
      if (this.awareness > 0.45) this.state = 'chase';
      else if (this.state === 'patrol') { this.state = 'search'; this.investigate = { ...this.lastSeen, at: now, strength: 0.7 }; }
    } else {
      this.awareness = Math.max(0, this.awareness - dt * (this.state === 'chase' ? 0.16 : 0.3));
      // hearing: sprinting nearby gives you away even unseen
      for (const r of ctx.runners) {
        if (r.state !== 'alive' || r.jammed) continue;
        const d = dist(e, r);
        if (d < hearingRange(r) * sense && (r.sprint || d < 7)) {
          if (this.state !== 'chase' || now - this.lastSeenAt > 3) {
            this.investigate = { x: r.x, z: r.z, at: now, strength: r.sprint ? 0.85 : 0.5 };
            if (this.state === 'patrol') this.state = 'search';
            this.searchUntil = Math.max(this.searchUntil, now + 7);
          }
          break;
        }
      }
      // footprint following: fresh prints near the hunter lead somewhere
      if (this.state !== 'chase' && ctx.footprints?.length) {
        let fresh = null;
        for (const f of ctx.footprints) {
          if (now - f.t > 22) continue;
          const d = Math.hypot(f.x - e.x, f.z - e.z);
          if (d < 7 && (!fresh || f.t > fresh.t)) fresh = f;
        }
        if (fresh && (!this.investigate || now - this.investigate.at > 2.5)) {
          // head along the trail: newest print + its direction
          this.investigate = { x: fresh.x + (fresh.dx || 0) * 6, z: fresh.z + (fresh.dz || 0) * 6, at: now, strength: 0.55 };
          if (this.state === 'patrol') this.state = 'search';
          this.searchUntil = Math.max(this.searchUntil, now + 6);
        }
      }
    }

    // --- behaviour ---
    e.crouch = false;
    if (this.state === 'chase' && this.target && this.target.state === 'alive') {
      const t = this.target;
      const d = dist(e, t);
      e.sprint = d > 5;
      // intercept: aim where they're heading
      const lead = Math.min(1.1, d / 14);
      const aim = { x: t.x + (t.vx || 0) * lead, z: t.z + (t.vz || 0) * lead };
      this.goTo(aim, dt, now, speedBoost);
      if (!best && now - this.lastSeenAt > 4.5) { // lost them
        this.state = 'search';
        this.investigate = { ...(this.lastSeen || { x: e.x, z: e.z }), at: now, strength: 0.8 };
        this.searchUntil = now + 9; this.awareness = Math.min(this.awareness, 0.4);
        this.path = null; this.repathAt = 0;
      }
    } else if (this.state === 'search' && this.investigate) {
      const d = dist(e, this.investigate);
      e.sprint = d > 26;
      if (d > 2.4) this.goTo(this.investigate, dt, now, speedBoost * 0.98);
      else { // arrived: scan around
        this.stop(); this.scanPhase += dt * 1.7;
        e.yaw = (e.yaw || 0) + Math.sin(this.scanPhase) * dt * 2.4;
        if (now > this.searchUntil) { this.state = 'patrol'; this.investigate = null; this.patrolPoint = null; }
      }
      if (now > this.searchUntil + 8) { this.state = 'patrol'; this.investigate = null; this.patrolPoint = null; }
    } else {
      this.state = 'patrol';
      e.sprint = false;
      if (!this.patrolPoint || dist(e, this.patrolPoint) < 3) this.patrolPoint = this._pickPatrol(ctx);
      this.goTo(this.patrolPoint, dt, now, speedBoost * 0.92);
    }
    return { awareness: this.awareness, targetId: this.target?.id ?? null, state: this.state };
  }
  _pickPatrol(ctx) {
    // bias patrol toward extraction when open, else street intersections
    if (ctx.extractionOpen && Math.random() < 0.55) {
      const z = ctx.city.extractionZones[Math.floor(Math.random() * ctx.city.extractionZones.length)];
      return { x: z.x + (Math.random() - 0.5) * 26, z: z.z + (Math.random() - 0.5) * 26 };
    }
    const half = WORLD.half;
    const snap = v => Math.round(v / 40) * 40;
    return {
      x: Math.max(-half + 8, Math.min(half - 8, snap((Math.random() - 0.5) * WORLD.size))),
      z: Math.max(-half + 8, Math.min(half - 8, snap((Math.random() - 0.5) * WORLD.size))),
    };
  }
}

/* ---------------- AI RUNNER ---------------- */
export class AIRunner extends Brain {
  constructor(entity, city, difficulty = 'normal') {
    super(entity, city);
    this.diff = DIFFICULTY[difficulty] || DIFFICULTY.normal;
    this.state = 'hide';       // hide | flee | extract
    this.hideSpot = null; this.wanderAt = 0; this.panic = 0;
    this.boostCooldownAt = 0;
  }
  _nearestCamo(from) {
    let best = null, bd = 1e9;
    for (const c of this.city.camoZones) {
      const d = Math.hypot(c.x - from.x, c.z - from.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  /**
   * ctx: {city, hunter, hunterReleased, visionRange, extractionOpen, extractionZones, now, onBoost}
   */
  update(dt, ctx) {
    const e = this.e, now = ctx.now;
    if (e.state !== 'alive') { this.stop(); return; }
    // flee the NEAREST seeker (caught hiders join the seekers)
    const seekers = ctx.seekers?.length ? ctx.seekers : (ctx.hunter ? [ctx.hunter] : []);
    const hunter = seekers.length
      ? seekers.reduce((a, b) => (dist(e, a) < dist(e, b) ? a : b)) : null;
    const dH = hunter ? dist(e, hunter) : 999;
    const seesHunter = hunter && ctx.hunterReleased &&
      dH < 38 && hasLineOfSight(e, hunter, ctx.city.buildings);
    const hunterSeesMe = hunter && ctx.hunterReleased &&
      canSee(hunter, e, ctx, 1).seen;
    this.panic = Math.max(0, this.panic - dt * 0.25);
    if (hunterSeesMe) this.panic = 1;
    else if (seesHunter && dH < 20) this.panic = Math.max(this.panic, 0.7);

    const boost = e.boostUntil && now < e.boostUntil ? 1.45 : 1;

    if (ctx.extractionOpen && this.panic < 0.85) {
      // make for the nearest extraction ring, skirting the hunter
      let zone = null, zd = 1e9;
      for (const z of ctx.extractionZones) { const d = dist(e, z); if (d < zd) { zd = d; zone = z; } }
      const hunterNearZone = hunter && dist(hunter, zone) < 18;
      if (zone && !(hunterNearZone && zd > 22)) {
        this.state = 'extract';
        e.crouch = false; e.sprint = dH < 30 || zd < 26;
        this.goTo(zone, dt, now, boost);
        return;
      }
    }

    if (ctx.hunterReleased && (this.panic > 0.35 || dH < 15)) {
      this.state = 'flee';
      // flee vector: away from hunter, bent toward camo / extraction
      let fx = e.x - hunter.x, fz = e.z - hunter.z;
      const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      const camo = this._nearestCamo(e);
      let tx = e.x + fx * 34, tz = e.z + fz * 34;
      if (camo && dH > 12) { tx = tx * 0.45 + camo.x * 0.55; tz = tz * 0.45 + camo.z * 0.55; }
      if (ctx.extractionOpen) {
        const z = ctx.extractionZones.reduce((a, b) => dist(e, a) < dist(e, b) ? a : b);
        tx = tx * 0.6 + z.x * 0.4; tz = tz * 0.6 + z.z * 0.4;
      }
      const lim = WORLD.half - 6;
      tx = Math.max(-lim, Math.min(lim, tx)); tz = Math.max(-lim, Math.min(lim, tz));
      e.crouch = false;
      e.sprint = dH < 24;
      if (dH < 11 && now >= this.boostCooldownAt) { // burn boost to break away
        e.boostUntil = now + 4; this.boostCooldownAt = now + 25;
        ctx.onBoost?.(e);
      }
      this.goTo({ x: tx, z: tz }, dt, now, boost);
      // if we broke line of sight inside camo, go quiet
      if (inCamo(e, ctx.city.camoZones) && !hunterSeesMe && dH > 13) {
        this.panic = Math.min(this.panic, 0.3); this.state = 'hide'; this.hideSpot = { x: e.x, z: e.z };
      }
      return;
    }

    // hide / reposition quietly
    this.state = 'hide';
    if (!this.hideSpot || now > this.wanderAt || dist(e, this.hideSpot) < 1.6) {
      const camo = this._nearestCamo({ x: e.x + (Math.random() - 0.5) * 70, z: e.z + (Math.random() - 0.5) * 70 });
      this.hideSpot = camo
        ? { x: camo.x + (Math.random() - 0.5) * camo.r, z: camo.z + (Math.random() - 0.5) * camo.r }
        : { x: e.x + (Math.random() - 0.5) * 40, z: e.z + (Math.random() - 0.5) * 40 };
      this.wanderAt = now + 14 + Math.random() * 16;
      this.path = null; this.repathAt = 0;
    }
    const dHide = dist(e, this.hideSpot);
    const inC = inCamo(e, ctx.city.camoZones);
    if (dHide < 1.6) {
      this.stop();
      e.sprint = false;
      e.crouch = inC || dH < 30;               // crouch in cover / when hunter is near
      if (hunter) e.yaw = Math.atan2(hunter.x - e.x, hunter.z - e.z); // watch the threat
    } else {
      e.sprint = false;
      e.crouch = dH < 22 && ctx.hunterReleased; // sneak when close
      this.goTo(this.hideSpot, dt, now, boost);
    }
  }
}
