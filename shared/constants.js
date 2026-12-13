// USER HUNTER — EXTREME shared constants (client + server)
// Open-world hide & seek: 1 seeker (hunter) vs 1-9 hiders (runners).
export const TICK_HZ = 20;
export const MIN_PLAYERS = 2;   // a round needs at least seeker + 1 hider
export const MAX_PLAYERS = 10;  // room cap: 1 seeker + up to 9 hiders
export const WORLD = { size: 720, half: 360 }; // metres, square open world
export const SPEEDS = { walk: 5.6, sprint: 9.0, crouch: 2.8, hunterWalk: 6.0, hunterSprint: 9.4 };
export const PLAYER_RADIUS = 0.45;
export const TAG_RANGE = 2.4;
export const TAG_COOLDOWN_MS = 1200;
export const HIDE_SECONDS = 20;      // hiders scatter; seeker frozen + blinded
export const ROUND_SECONDS = 360;    // seek phase length (6 minutes)
export const HUNTER_RELEASE_DELAY_S = HIDE_SECONDS; // legacy alias
export const EXTRACTION = { radius: 5, unlockAtSecondsLeft: 90 }; // opens in last 90s
export const DETECTION = {
  hunterVisionDay: 42, hunterVisionNight: 24, hunterVisionFog: 18, hunterVisionRain: 30,
  soundSprint: 30, soundWalk: 11, soundCrouch: 3,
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
  { id: 'first_escape', name: 'Ghost', desc: 'Escape a round as a hider' },
  { id: 'first_tag', name: 'First Catch (Non-Lethal)', desc: 'Catch your first hider' },
  { id: 'hat_trick', name: 'Hat Trick', desc: 'Catch 3 hiders in one round' },
  { id: 'survivor_10', name: 'Untouchable', desc: 'Survive 10 rounds' },
  { id: 'level_5', name: 'Veteran', desc: 'Reach level 5' },
];
export const COLORS = { bg: '#0a1710', forest: '#12291b', panel: '#0f2016', lime: '#b6f09c', limeDim: '#7fb069', text: '#e8f5e9', danger: '#ff5d5d', amber: '#ffc857' };
export const AVATAR_COLORS = ['#b6f09c', '#7fd1f0', '#ffc857', '#ff8fab', '#c3a6ff', '#8affd1', '#ffb26b', '#f0f0f0', '#6bffb8', '#ff5d5d'];
