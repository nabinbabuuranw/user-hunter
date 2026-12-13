// Input validation + anti-cheat helpers. Everything a client sends is
// untrusted: names are sanitised, movement vectors are clamped/normalised,
// and per-socket events pass through a token-bucket rate limiter.
import { AVATAR_COLORS } from '../shared/constants.js';

export const MAX_NAME_LENGTH = 16;

/** Strip markup/control characters, collapse whitespace, cap length. */
export function sanitizeName(name) {
  if (typeof name !== 'string') return 'Player';
  const cleaned = name
    .normalize('NFKC')
    .replace(/[<>&"'`\\]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return cleaned.length >= 1 ? cleaned : 'Player';
}

/** Only accept a #rrggbb hex colour, otherwise fall back to a palette colour. */
export function sanitizeColor(color) {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim().toLowerCase();
  }
  return AVATAR_COLORS[0];
}

function finiteNumber(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** Wrap an angle to [-PI, PI]. */
export function wrapAngle(angle) {
  let a = finiteNumber(angle, 0) % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Clamp a raw player:input payload into a safe shape.
 * The direction vector is normalised so diagonal / oversized inputs can
 * never exceed unit magnitude (the server multiplies by the speed cap).
 */
export function clampInput(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  let dx = clamp(finiteNumber(input.dx), -1, 1);
  let dz = clamp(finiteNumber(input.dz), -1, 1);
  const mag = Math.hypot(dx, dz);
  if (mag > 1) {
    dx /= mag;
    dz /= mag;
  }
  const crouch = input.crouch === true;
  return {
    seq: Math.max(0, Math.floor(finiteNumber(input.seq))),
    dx,
    dz,
    // Crouching and sprinting are mutually exclusive; crouch wins.
    sprint: input.sprint === true && !crouch,
    crouch,
    yaw: wrapAngle(input.yaw),
    flashlight: input.flashlight === true,
  };
}

/**
 * Per-key token bucket. `allow(key)` consumes one token if available.
 * Time is injectable for deterministic tests.
 */
export class RateLimiter {
  constructor(options = {}) {
    if (typeof options === 'number') options = { capacity: options };
    this.capacity = options.capacity ?? 60;
    this.refillPerSec = options.refillPerSec ?? 40;
    this.buckets = new Map(); // key -> { tokens, updatedAt }
  }

  allow(key, now = Date.now(), cost = 1) {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.capacity, updatedAt: now };
      this.buckets.set(key, bucket);
    }
    const elapsedSec = Math.max(0, (now - bucket.updatedAt) / 1000);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSec * this.refillPerSec);
    bucket.updatedAt = now;
    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return true;
    }
    return false;
  }

  /** Tokens currently available for a key (after refill). */
  available(key, now = Date.now()) {
    const bucket = this.buckets.get(key);
    if (!bucket) return this.capacity;
    const elapsedSec = Math.max(0, (now - bucket.updatedAt) / 1000);
    return Math.min(this.capacity, bucket.tokens + elapsedSec * this.refillPerSec);
  }

  remove(key) {
    this.buckets.delete(key);
  }

  reset() {
    this.buckets.clear();
  }
}

// --- Speed / teleport anti-cheat -------------------------------------------
// Movement is server-authoritative, so these are defence-in-depth checks
// (and used by tests to assert the simulation never exceeds the cap).

/** Maximum legal displacement (metres) over dtSeconds at maxSpeed. */
export function maxDisplacement(dtSeconds, maxSpeed, tolerance = 1.15) {
  return Math.max(0, dtSeconds) * Math.max(0, maxSpeed) * tolerance;
}

/** True if moving prev -> next in dtSeconds is within the speed cap. */
export function isSpeedPlausible(prev, next, dtSeconds, maxSpeed, tolerance = 1.15) {
  if (!prev || !next) return false;
  const dist = Math.hypot(next.x - prev.x, next.z - prev.z);
  return dist <= maxDisplacement(dtSeconds, maxSpeed, tolerance) + 1e-9;
}

/** True if the jump prev -> next looks like a teleport cheat. */
export function isTeleport(prev, next, dtSeconds, maxSpeed, tolerance = 1.15) {
  return !isSpeedPlausible(prev, next, dtSeconds, maxSpeed, tolerance);
}

/**
 * Clamp a proposed position so it is at most maxDisplacement from prev.
 * Returns a new {x, z}.
 */
export function clampDisplacement(prev, next, dtSeconds, maxSpeed, tolerance = 1) {
  const dx = next.x - prev.x;
  const dz = next.z - prev.z;
  const dist = Math.hypot(dx, dz);
  const cap = maxDisplacement(dtSeconds, maxSpeed, tolerance);
  if (dist <= cap || dist === 0) return { x: next.x, z: next.z };
  const scale = cap / dist;
  return { x: prev.x + dx * scale, z: prev.z + dz * scale };
}
