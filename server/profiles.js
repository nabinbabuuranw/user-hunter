// Player profiles persisted to a JSON file (server/data/profiles.json).
// Synchronous, atomic-ish writes (tmp file + rename); a missing or corrupt
// file degrades gracefully to an empty store instead of crashing the server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { levelForXp } from '../shared/constants.js';
import { sanitizeName, sanitizeColor } from './validation.js';

const DEFAULT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'profiles.json');

function blankStats() {
  return { games: 0, escapes: 0, tags: 0, survivals: 0, wins: 0, maxTagsInRound: 0 };
}

function blankProfile(name, color) {
  const now = new Date().toISOString();
  return {
    name,
    color: sanitizeColor(color),
    xp: 0,
    level: 1,
    stats: blankStats(),
    achievements: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** Achievement predicates, keyed by the ids in shared/constants ACHIEVEMENTS. */
const ACHIEVEMENT_CHECKS = {
  first_escape: (p) => p.stats.escapes >= 1,
  first_tag: (p) => p.stats.tags >= 1,
  hat_trick: (p) => p.stats.maxTagsInRound >= 3,
  survivor_10: (p) => p.stats.survivals >= 10,
  level_5: (p) => p.level >= 5,
};

export class ProfileStore {
  constructor(filePath = DEFAULT_FILE) {
    this.filePath = filePath;
    this.profiles = new Map(); // lowercased name -> profile
    this.load();
  }

  load() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    } catch {
      /* directory creation is best-effort; save() will retry */
    }
    let raw;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch {
      return; // missing file: start empty
    }
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : Object.values(parsed ?? {});
      for (const entry of list) {
        if (!entry || typeof entry.name !== 'string') continue;
        const profile = { ...blankProfile(entry.name, entry.color), ...entry };
        profile.stats = { ...blankStats(), ...(entry.stats ?? {}) };
        profile.achievements = Array.isArray(entry.achievements) ? entry.achievements : [];
        profile.xp = Math.max(0, Math.floor(Number(entry.xp) || 0));
        profile.level = levelForXp(profile.xp);
        this.profiles.set(profile.name.toLowerCase(), profile);
      }
    } catch {
      // Corrupt JSON: start empty rather than taking the server down.
      this.profiles.clear();
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...this.profiles.values()], null, 2));
      fs.renameSync(tmp, this.filePath);
      return true;
    } catch {
      return false;
    }
  }

  get(name) {
    return this.profiles.get(sanitizeName(name).toLowerCase()) ?? null;
  }

  getOrCreate(name, color) {
    const cleanName = sanitizeName(name);
    const key = cleanName.toLowerCase();
    let profile = this.profiles.get(key);
    if (!profile) {
      profile = blankProfile(cleanName, color);
      this.profiles.set(key, profile);
      this.save();
    } else if (color) {
      profile.color = sanitizeColor(color);
    }
    return profile;
  }

  /** Add XP (never negative), recompute level, check achievements. */
  addXp(name, amount) {
    const profile = this.getOrCreate(name);
    profile.xp += Math.max(0, Math.floor(Number(amount) || 0));
    profile.level = levelForXp(profile.xp);
    profile.updatedAt = new Date().toISOString();
    const unlocked = this.checkAchievements(profile);
    this.save();
    return { profile, unlocked };
  }

  /**
   * Record a finished round for a player and award its XP.
   * outcome: 'escaped' | 'captured' | 'survived' | 'win' | 'lose'
   * Returns { profile, unlocked } with newly unlocked achievement ids.
   */
  recordResult(name, { outcome, xpGained = 0, tagsInRound = 0 } = {}) {
    const profile = this.getOrCreate(name);
    profile.stats.games += 1;
    if (outcome === 'escaped') profile.stats.escapes += 1;
    if (outcome === 'escaped' || outcome === 'survived') profile.stats.survivals += 1;
    if (outcome === 'escaped' || outcome === 'survived' || outcome === 'win') profile.stats.wins += 1;
    const tags = Math.max(0, Math.floor(Number(tagsInRound) || 0));
    profile.stats.tags += tags;
    profile.stats.maxTagsInRound = Math.max(profile.stats.maxTagsInRound, tags);
    profile.xp += Math.max(0, Math.floor(Number(xpGained) || 0));
    profile.level = levelForXp(profile.xp);
    profile.updatedAt = new Date().toISOString();
    const unlocked = this.checkAchievements(profile);
    this.save();
    return { profile, unlocked };
  }

  /** Unlock any achievements whose conditions are now met. Returns new ids. */
  checkAchievements(profile) {
    const unlocked = [];
    for (const [id, check] of Object.entries(ACHIEVEMENT_CHECKS)) {
      if (!profile.achievements.includes(id) && check(profile)) {
        profile.achievements.push(id);
        unlocked.push(id);
      }
    }
    return unlocked;
  }

  leaderboard(topN = 10) {
    return [...this.profiles.values()]
      .sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name))
      .slice(0, Math.max(0, topN))
      .map((p) => ({
        name: p.name,
        color: p.color,
        xp: p.xp,
        level: p.level,
        stats: { ...p.stats },
        achievements: [...p.achievements],
      }));
  }
}

export { DEFAULT_FILE as DEFAULT_PROFILES_FILE };
