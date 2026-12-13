// Deterministic procedural city layout shared by client rendering + server collision.
// Seeded RNG so every client/server generates the identical city.
import { WORLD } from './constants.js';

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const CITY_SEED = 1337;
const BLOCK = 40;          // block pitch (building plot + street)
const STREET = 12;         // street width
const PLOT = BLOCK - STREET;

export function generateCity(seed = CITY_SEED) {
  const rand = mulberry32(seed);
  const buildings = [];    // {x,z,w,d,h} centre + size, AABB collision
  const camoZones = [];    // {x,z,r} bushes / park
  const props = [];        // {x,z,type} lamps, crates (visual; crates collide lightly via r)
  const half = WORLD.half;
  for (let bx = -half + BLOCK / 2; bx < half; bx += BLOCK) {
    for (let bz = -half + BLOCK / 2; bz < half; bz += BLOCK) {
      const roll = rand();
      if (roll < 0.14) {
        // park block: camo
        camoZones.push({ x: bx, z: bz, r: PLOT * 0.62 });
        for (let i = 0; i < 7; i++) props.push({ x: bx + (rand() - 0.5) * PLOT, z: bz + (rand() - 0.5) * PLOT, type: 'tree' });
        continue;
      }
      if (roll < 0.22) {
        // plaza: crates + camo bushes at edges
        for (let i = 0; i < 6; i++) props.push({ x: bx + (rand() - 0.5) * PLOT, z: bz + (rand() - 0.5) * PLOT, type: 'crate' });
        camoZones.push({ x: bx + PLOT * 0.35, z: bz - PLOT * 0.35, r: 5 });
        continue;
      }
      // building block: 1 large or 2-4 smaller buildings
      const n = rand() < 0.45 ? 1 : (rand() < 0.5 ? 2 : 4);
      if (n === 1) {
        buildings.push({ x: bx, z: bz, w: PLOT * (0.8 + rand() * 0.2), d: PLOT * (0.8 + rand() * 0.2), h: 10 + rand() * 26 });
      } else {
        const cells = n === 2 ? [[-0.25, 0], [0.25, 0]] : [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];
        for (const [cx, cz] of cells) {
          if (rand() < 0.12) { camoZones.push({ x: bx + cx * PLOT, z: bz + cz * PLOT, r: 5.5 }); continue; }
          buildings.push({ x: bx + cx * PLOT, z: bz + cz * PLOT, w: PLOT * 0.42, d: PLOT * 0.42, h: 7 + rand() * 20 });
        }
      }
    }
  }
  // street lamps along grid
  for (let x = -half + BLOCK; x < half; x += BLOCK)
    for (let z = -half + 10; z < half; z += 30) props.push({ x: x - STREET / 2 + 1, z, type: 'lamp' });
  const extractionZones = [
    { x: -half + 14, z: -half + 14, r: 4 },
    { x: half - 14, z: half - 14, r: 4 },
  ];
  const spawns = {
    hunter: { x: 0, z: 0 },
    runners: [
      { x: -60, z: -60 }, { x: 60, z: -60 }, { x: -60, z: 60 }, { x: 60, z: 60 },
      { x: -90, z: 0 }, { x: 90, z: 0 }, { x: 0, z: -90 }, { x: 0, z: 90 }, { x: -30, z: 90 },
    ],
  };
  return { buildings, camoZones, props, extractionZones, spawns, block: BLOCK, street: STREET };
}

// Circle (player) vs building AABBs + world bounds. Returns corrected position.
export function collide(pos, radius, buildings) {
  let { x, z } = pos;
  const lim = WORLD.half - radius - 0.5;
  x = Math.max(-lim, Math.min(lim, x));
  z = Math.max(-lim, Math.min(lim, z));
  for (const b of buildings) {
    const dx = x - b.x, dz = z - b.z;
    const px = b.w / 2 + radius - Math.abs(dx);
    const pz = b.d / 2 + radius - Math.abs(dz);
    if (px > 0 && pz > 0) {
      if (px < pz) x = b.x + Math.sign(dx || 1) * (b.w / 2 + radius);
      else z = b.z + Math.sign(dz || 1) * (b.d / 2 + radius);
    }
  }
  return { x, z };
}

export function inCamo(pos, camoZones) {
  return camoZones.some(c => (pos.x - c.x) ** 2 + (pos.z - c.z) ** 2 <= c.r * c.r);
}
export function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
// Line-of-sight: sample segment against building AABBs (2D).
export function hasLineOfSight(a, b, buildings) {
  const steps = Math.max(4, Math.floor(dist(a, b) / 2));
  for (let i = 1; i < steps; i++) {
    const t = i / steps, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
    for (const bd of buildings)
      if (Math.abs(x - bd.x) < bd.w / 2 && Math.abs(z - bd.z) < bd.d / 2) return false;
  }
  return true;
}
