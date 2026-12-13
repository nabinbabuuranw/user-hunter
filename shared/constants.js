// USER HUNTER — EXTREME shared constants (client + server)
export const TICK_HZ = 20;
export const MAX_PLAYERS = 10;
export const WORLD = { size: 240, half: 120 }; // metres, square city
export const SPEEDS = { walk: 5.2, sprint: 8.4, crouch: 2.6, hunterWalk: 5.6, hunterSprint: 8.8 };
export const PLAYER_RADIUS = 0.45;
export const TAG_RANGE = 2.2;
export const TAG_COOLDOWN_MS = 1200;
export const ROUND_SECONDS = 300;
export const HUNTER_RELEASE_DELAY_S = 8; // runners get head start
export const EXTRACTION = { radius: 4, unlockAtSecondsLeft: 120 }; // extraction opens in last 2 min
export const DETECTION = {
  hunterVisionDay: 34, hunterVisionNight: 20, hunterVisionFog: 16, hunterVisionRain: 26,
  soundSprint: 26, soundWalk: 10, soundCrouch: 3,
  camoFactor: 0.35, crouchFactor: 0.6, flashlightFactor: 1.8,
};
export const ITEMS = {
  decoy: { cooldownMs: 20000, label: 'Decoy' },
  boost: { cooldownMs: 25000, durationMs: 4000, factor: 1.45, label: 'Speed Boost' },
  jammer: { cooldownMs: 30000, durationMs: 6000, label: 'Radar Jammer' },
};
export const XP = { survivePerSecond: 1, escape: 150, tag: 100, win: 200, play: 25 };
export const LEVELS = [0, 200, 500, 1000, 1800, 3000, 4500, 6500, 9000, 12000];
export function levelForXp(xp) { let l = 1; for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i]) l = i + 1; return l; }
export const ACHIEVEMENTS = [
  { id: 'first_escape', name: 'Ghost', desc: 'Escape a round as a runner' },
  { id: 'first_tag', name: 'First Blood (Non-Lethal)', desc: 'Tag your first runner' },
  { id: 'hat_trick', name: 'Hat Trick', desc: 'Tag 3 runners in one round' },
  { id: 'survivor_10', name: 'Untouchable', desc: 'Survive 10 rounds' },
  { id: 'level_5', name: 'Veteran', desc: 'Reach level 5' },
];
export const COLORS = { bg: '#0a1710', forest: '#12291b', panel: '#0f2016', lime: '#b6f09c', limeDim: '#7fb069', text: '#e8f5e9', danger: '#ff5d5d', amber: '#ffc857' };
export const AVATAR_COLORS = ['#b6f09c', '#7fd1f0', '#ffc857', '#ff8fab', '#c3a6ff', '#8affd1', '#ffb26b', '#f0f0f0', '#6bffb8', '#ff5d5d'];
