import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeName, sanitizeColor, clampInput, RateLimiter,
  isSpeedPlausible, isTeleport, clampDisplacement, MAX_NAME_LENGTH,
} from '../server/validation.js';

test('sanitizeName strips markup/control chars and caps length', () => {
  assert.equal(sanitizeName('<script>alert(1)</script>'), 'scriptalert(1)/s'); // markup stripped, capped at 16
  assert.equal(sanitizeName('  A   B  '), 'A B');
  assert.equal(sanitizeName('a'.repeat(40)).length, MAX_NAME_LENGTH);
  assert.equal(sanitizeName(''), 'Player');
  assert.equal(sanitizeName(null), 'Player');
  assert.equal(sanitizeName(42), 'Player');
  assert.equal(sanitizeName('"><img>'), 'img');
});

test('sanitizeColor only accepts #rrggbb', () => {
  assert.equal(sanitizeColor('#A1B2C3'), '#a1b2c3');
  assert.match(sanitizeColor('red; background:url(x)'), /^#[0-9a-f]{6}$/);
  assert.match(sanitizeColor(undefined), /^#[0-9a-f]{6}$/);
});

test('clampInput normalises oversized/diagonal vectors to unit magnitude', () => {
  const big = clampInput({ dx: 10, dz: 10, sprint: true });
  assert.ok(Math.hypot(big.dx, big.dz) <= 1 + 1e-9);
  const diag = clampInput({ dx: 1, dz: 1 });
  assert.ok(Math.abs(Math.hypot(diag.dx, diag.dz) - 1) < 1e-9);
  const small = clampInput({ dx: 0.3, dz: -0.4 });
  assert.equal(small.dx, 0.3);
  assert.equal(small.dz, -0.4);
});

test('clampInput handles garbage and crouch overrides sprint', () => {
  const input = clampInput({ dx: 'x', dz: NaN, yaw: Infinity, sprint: true, crouch: true, seq: -5 });
  assert.equal(input.dx, 0);
  assert.equal(input.dz, 0);
  assert.equal(input.yaw, 0);
  assert.equal(input.sprint, false);
  assert.equal(input.crouch, true);
  assert.equal(input.seq, 0);
  assert.deepEqual(clampInput(null).dx, 0);
});

test('RateLimiter token bucket: burst, exhaustion, refill, per-key isolation', () => {
  const limiter = new RateLimiter({ capacity: 3, refillPerSec: 10 });
  const t0 = 1_000_000;
  assert.equal(limiter.allow('a', t0), true);
  assert.equal(limiter.allow('a', t0), true);
  assert.equal(limiter.allow('a', t0), true);
  assert.equal(limiter.allow('a', t0), false); // bucket empty
  assert.equal(limiter.allow('b', t0), true); // other key unaffected
  assert.equal(limiter.allow('a', t0 + 100), true); // 0.1s * 10/s = 1 token
  assert.equal(limiter.allow('a', t0 + 100), false);
  assert.equal(limiter.allow('a', t0 + 10_000), true); // refills to capacity
  limiter.remove('a');
  assert.equal(limiter.available('a', t0), 3);
});

test('speed/teleport anti-cheat helpers', () => {
  const prev = { x: 0, z: 0 };
  assert.equal(isSpeedPlausible(prev, { x: 0.4, z: 0 }, 0.05, 8.8), true); // 8 m/s
  assert.equal(isTeleport(prev, { x: 50, z: 0 }, 0.05, 8.8), true);
  const clamped = clampDisplacement(prev, { x: 100, z: 0 }, 1, 5);
  assert.equal(clamped.x, 5);
  assert.equal(clamped.z, 0);
});
