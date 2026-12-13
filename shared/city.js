// Deterministic procedural OPEN WORLD shared by client rendering + server collision.
// Seeded RNG so every client/server generates the identical world.
// 720x720 m, go anywhere: downtown city, forest, hills, market, village,
// parkland and a river with two bridges. Only buildings/stalls/rocks collide;
// the only hard boundary is the marked world edge.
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
const BLOCK = 40;          // block pitch (plot + street/path)
const STREET = 12;         // street width in built-up zones
const PLOT = BLOCK - STREET;

// River runs east-west across the south; two bridges cross it.
export const RIVER = { zMin: 205, zMax: 245 };
export const BRIDGES = [
  { xMin: -9, xMax: 9, zMin: RIVER.zMin - 6, zMax: RIVER.zMax + 6 },
  { xMin: 186, xMax: 214, zMin: RIVER.zMin - 6, zMax: RIVER.zMax + 6 },
];
export function inRiver(pos) {
  return pos.z >= RIVER.zMin && pos.z <= RIVER.zMax && Math.abs(pos.x) <= WORLD.half;
}
export function onBridge(pos) {
  return BRIDGES.some(b => pos.x >= b.xMin && pos.x <= b.xMax && pos.z >= b.zMin && pos.z <= b.zMax);
}
/** Movement multiplier for terrain: wading the river is slow, bridges are fast. */
export function terrainFactor(pos) {
  if (inRiver(pos) && !onBridge(pos)) return 0.45;
  return 1;
}

/** Which district a point belongs to (drives generation + ground painting). */
export function zoneAt(x, z) {
  if (z >= RIVER.zMin && z <= RIVER.zMax) return 'river';
  if (Math.abs(x) <= 180 && z >= -180 && z <= 180) return 'downtown';
  if (x < -180 && z < 0) return 'forest';
  if (x > 180 && z < 0) return 'hills';
  if (x < -180 && z >= 0 && z < RIVER.zMin) return 'market';
  if (x > 180 && z >= 0 && z < RIVER.zMin) return 'park';
  if (z > RIVER.zMax && x < 0) return 'village';
  if (z > RIVER.zMax) return 'meadow';
  return 'park'; // north strip above downtown
}
export const ZONES = [
  { id: 'downtown', name: 'Downtown', x: 0, z: 0 },
  { id: 'forest', name: 'Pine Forest', x: -270, z: -180 },
  { id: 'hills', name: 'Hills', x: 270, z: -180 },
  { id: 'market', name: 'Market', x: -270, z: 100 },
  { id: 'park', name: 'Parkland', x: 270, z: 100 },
  { id: 'village', name: 'Village', x: -180, z: 300 },
  { id: 'meadow', name: 'Meadow', x: 180, z: 300 },
  { id: 'river', name: 'River', x: 100, z: 225 },
];

export function generateCity(seed = CITY_SEED) {
  const rand = mulberry32(seed);
  const buildings = [];    // {x,z,w,d,h,kind} centre + size, AABB collision
  const camoZones = [];    // {x,z,r} bushes / forest / park hiding spots
  const props = [];        // {x,z,type,s?} tree|crate|lamp|stall|rock|hill
  const half = WORLD.half;
  const scatter = (bx, bz, n, type, spread = PLOT) => {
    for (let i = 0; i < n; i++) {
      props.push({ x: bx + (rand() - 0.5) * spread, z: bz + (rand() - 0.5) * spread, type, s: 0.8 + rand() * 0.7 });
    }
  };

  for (let bx = -half + BLOCK / 2; bx < half; bx += BLOCK) {
    for (let bz = -half + BLOCK / 2; bz < half; bz += BLOCK) {
      const zone = zoneAt(bx, bz);
      const roll = rand();
      if (zone === 'river') {
        // riverbank reeds/bushes on the edges, open water in the middle
        if (rand() < 0.7) camoZones.push({ x: bx, z: bz + (bz < 225 ? -12 : 12), r: 6 });
        scatter(bx, bz + (bz < 225 ? -14 : 14), 3, 'tree', PLOT);
        continue;
      }
      if (zone === 'forest') {
        camoZones.push({ x: bx, z: bz, r: PLOT * 0.66 });
        scatter(bx, bz, 13, 'tree', PLOT + 8);
        if (roll < 0.3) scatter(bx, bz, 2, 'rock');
        if (roll > 0.9) buildings.push({ x: bx, z: bz, w: 9, d: 8, h: 4.5, kind: 'cabin' }); // forest cabin
        continue;
      }
      if (zone === 'hills') {
        if (roll < 0.55) props.push({ x: bx, z: bz, type: 'hill', s: 0.8 + rand() * 0.9 });
        camoZones.push({ x: bx + (rand() - 0.5) * 16, z: bz + (rand() - 0.5) * 16, r: 8 });
        scatter(bx, bz, 5, 'tree', PLOT + 6);
        scatter(bx, bz, 3, 'rock');
        continue;
      }
      if (zone === 'market') {
        // rows of market stalls with alleys between them — prime hiding
        for (let sx = -12; sx <= 12; sx += 12) {
          for (let sz = -12; sz <= 12; sz += 12) {
            if (rand() < 0.18) continue; // gaps = alleys
            const x = bx + sx + (rand() - 0.5) * 2, z = bz + sz + (rand() - 0.5) * 2;
            props.push({ x, z, type: 'stall', s: 0.9 + rand() * 0.3 });
            buildings.push({ x, z, w: 5.5, d: 5, h: 3.2, kind: 'stall' });
          }
        }
        scatter(bx, bz, 4, 'crate');
        if (roll < 0.4) camoZones.push({ x: bx + PLOT * 0.4, z: bz - PLOT * 0.4, r: 5 });
        continue;
      }
      if (zone === 'village') {
        // small houses with gardens
        const cells = [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];
        for (const [cx, cz] of cells) {
          if (rand() < 0.3) { camoZones.push({ x: bx + cx * PLOT, z: bz + cz * PLOT, r: 6 }); continue; }
          buildings.push({ x: bx + cx * PLOT, z: bz + cz * PLOT, w: 10 + rand() * 3, d: 9 + rand() * 3, h: 4 + rand() * 3, kind: 'house' });
        }
        scatter(bx, bz, 4, 'tree', PLOT + 6);
        scatter(bx, bz, 2, 'crate');
        continue;
      }
      if (zone === 'park' || zone === 'meadow') {
        camoZones.push({ x: bx, z: bz, r: PLOT * (zone === 'park' ? 0.6 : 0.45) });
        scatter(bx, bz, zone === 'park' ? 8 : 4, 'tree', PLOT + 8);
        if (roll < 0.35) scatter(bx, bz, 3, 'crate');
        if (roll > 0.85) props.push({ x: bx, z: bz, type: 'hill', s: 0.5 + rand() * 0.4 });
        continue;
      }
      // downtown: towers, park blocks, plazas (original city recipe)
      if (roll < 0.14) {
        camoZones.push({ x: bx, z: bz, r: PLOT * 0.62 });
        scatter(bx, bz, 7, 'tree');
        continue;
      }
      if (roll < 0.22) {
        scatter(bx, bz, 6, 'crate');
        camoZones.push({ x: bx + PLOT * 0.35, z: bz - PLOT * 0.35, r: 5 });
        continue;
      }
      const n = rand() < 0.45 ? 1 : (rand() < 0.5 ? 2 : 4);
      if (n === 1) {
        buildings.push({ x: bx, z: bz, w: PLOT * (0.8 + rand() * 0.2), d: PLOT * (0.8 + rand() * 0.2), h: 12 + rand() * 30, kind: 'tower' });
      } else {
        const cells = n === 2 ? [[-0.25, 0], [0.25, 0]] : [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];
        for (const [cx, cz] of cells) {
          if (rand() < 0.12) { camoZones.push({ x: bx + cx * PLOT, z: bz + cz * PLOT, r: 5.5 }); continue; }
          buildings.push({ x: bx + cx * PLOT, z: bz + cz * PLOT, w: PLOT * 0.42, d: PLOT * 0.42, h: 8 + rand() * 22, kind: 'tower' });
        }
      }
    }
  }
  // street lamps in built-up zones + along the river bridges
  for (let x = -half + BLOCK; x < half; x += BLOCK)
    for (let z = -half + 10; z < half; z += 40) {
      const zone = zoneAt(x, z);
      if (zone === 'downtown' || zone === 'market' || zone === 'village') {
        props.push({ x: x - STREET / 2 + 1, z, type: 'lamp' });
      }
    }
  for (const b of BRIDGES) {
    props.push({ x: b.xMin + 1, z: 225, type: 'lamp' }, { x: b.xMax - 1, z: 225, type: 'lamp' });
  }
  // central plaza stays open: clear anything colliding near seeker spawn
  const clear = buildings.filter(b => Math.hypot(b.x, b.z) > 26);
  // extraction rings near the four corners (hiders escape there late-round)
  const extractionZones = [
    { x: -half + 26, z: -half + 26, r: 5 },
    { x: half - 26, z: -half + 26, r: 5 },
    { x: -half + 26, z: half - 26, r: 5 },
    { x: half - 26, z: half - 26, r: 5 },
  ];
  const spawns = {
    hunter: { x: 0, z: 0 }, // central plaza
    // hiders ring the plaza at hide-phase sprint distance, facing outward
    runners: [
      { x: -70, z: -70 }, { x: 70, z: -70 }, { x: -70, z: 70 }, { x: 70, z: 70 },
      { x: -110, z: 0 }, { x: 110, z: 0 }, { x: 0, z: -110 }, { x: 0, z: 110 },
      { x: -45, z: 120 },
    ],
  };
  return {
    buildings: clear, camoZones, props, extractionZones, spawns,
    block: BLOCK, street: STREET, zones: ZONES, river: RIVER, bridges: BRIDGES,
  };
}

// Circle (player) vs building AABBs + world bounds. Returns corrected position.
export function collide(pos, radius, buildings) {
  let { x, z } = pos;
  const lim = WORLD.half - radius - 0.5;
  x = Math.max(-lim, Math.min(lim, x));
  z = Math.max(-lim, Math.min(lim, z));
  for (const b of buildings) {
    const dx = x - b.x, dz = z - b.z;
    if (Math.abs(dx) > b.w / 2 + radius || Math.abs(dz) > b.d / 2 + radius) continue;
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
    for (const bd of buildings) {
      if (Math.abs(x - bd.x) > bd.w / 2 || Math.abs(z - bd.z) > bd.d / 2) continue;
      return false;
    }
  }
  return true;
}
