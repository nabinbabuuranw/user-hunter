// USER HUNTER — EXTREME · HUD, radar minimap, footprints pool, event feed
import * as THREE from 'three';
import { ITEMS } from '/shared/constants.js';

const $ = id => document.getElementById(id);
export function fmtTime(s) {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class HUD {
  constructor() {
    this.el = {
      root: $('hud'), role: $('hud-role'), roleLabel: $('hud-role-label'), roleSub: $('hud-role-sub'),
      timer: $('hud-timer'), phase: $('hud-phase'), alive: $('hud-alive-num'),
      detection: $('detection-wrap'), detectionFill: $('detection-fill'), detectionLabel: $('detection-label'),
      stamina: $('stamina-fill'), tagFill: $('tag-fill'), tagLabel: $('tag-meter-label'),
      feed: $('event-feed'), banner: $('center-banner'),
      camo: $('hud-camo'), jammed: $('hud-jammed'), boost: $('hud-boost'), weather: $('hud-weather'),
      sound: $('sound-indicator'), soundArrow: $('sound-arrow'), soundLabel: $('sound-label'),
      radar: $('radar'),
    };
    this.rctx = this.el.radar.getContext('2d');
    this.pings = [];        // {x,z,type,at} radar sound/event pings
    this._bannerTimer = null;
    this._soundUntil = 0;
    this.itemEls = {};
    document.querySelectorAll('.item-slot').forEach(b => { this.itemEls[b.dataset.item] = b; });
  }
  show() { this.el.root.classList.remove('hidden'); }
  hide() { this.el.root.classList.add('hidden'); }
  setRole(role) {
    const hunter = role === 'hunter';
    this.el.role.classList.toggle('hunter', hunter);
    this.el.roleLabel.textContent = hunter ? 'SEEKER' : 'HIDER';
    this.el.roleSub.textContent = hunter ? 'Find & catch every hider' : 'Hide · survive · reach extraction';
    this.el.tagLabel.textContent = hunter ? 'CATCH' : 'ESCAPE';
  }
  feed(message, kind = '') {
    const div = document.createElement('div');
    div.className = 'feed-item' + (kind ? ' ' + kind : '');
    div.textContent = message;
    this.el.feed.appendChild(div);
    while (this.el.feed.children.length > 5) this.el.feed.firstChild.remove();
    setTimeout(() => div.classList.add('fading'), 4200);
    setTimeout(() => div.remove(), 4900);
  }
  banner(text, ms = 2400) {
    this.el.banner.textContent = text;
    this.el.banner.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.el.banner.classList.add('hidden'), ms);
  }
  /** Directional sound cue relative to camera yaw. */
  soundCue(dx, dz, camYaw, label = 'FOOTSTEPS') {
    const world = Math.atan2(dx, dz);
    let rel = world - camYaw;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    this.el.soundArrow.style.transform = `rotate(${(-rel * 180 / Math.PI).toFixed(0)}deg)`;
    this.el.soundLabel.textContent = label;
    this.el.sound.classList.remove('hidden');
    this._soundUntil = performance.now() + 1400;
  }
  ping(x, z, type = 'sound') { this.pings.push({ x, z, type, at: performance.now() }); }
  /**
   * state: {timeLeft, phaseText, aliveCount, stamina 0..1, tagReady 0..1,
   *   detection 0..1, inCamo, jammed, boosted, weatherLabel, cooldowns {item:msLeft}}
   */
  update(s) {
    this.el.timer.textContent = fmtTime(s.timeLeft);
    this.el.timer.classList.toggle('urgent', s.timeLeft <= 30);
    this.el.phase.textContent = s.phaseText || '';
    this.el.alive.textContent = s.aliveCount;
    this.el.stamina.style.width = `${Math.round((s.stamina ?? 1) * 100)}%`;
    this.el.stamina.style.background = s.stamina < 0.25 ? 'var(--danger)' : 'var(--lime)';
    this.el.tagFill.style.width = `${Math.round((s.tagReady ?? 1) * 100)}%`;
    const det = Math.max(0, Math.min(1, s.detection || 0));
    this.el.detectionFill.style.width = `${Math.round(det * 100)}%`;
    this.el.detection.classList.toggle('hot', det > 0.55);
    this.el.detectionLabel.textContent = det > 0.85 ? 'SPOTTED!' : det > 0.55 ? 'SEEN' : det > 0.2 ? 'SUSPECTED' : det > 0.03 ? 'TRACKED' : 'HIDDEN';
    this.el.camo.classList.toggle('hidden', !s.inCamo);
    this.el.jammed.classList.toggle('hidden', !s.jammed);
    this.el.boost.classList.toggle('hidden', !s.boosted);
    if (s.weatherLabel) this.el.weather.textContent = s.weatherLabel;
    if (performance.now() > this._soundUntil) this.el.sound.classList.add('hidden');
    for (const [item, btn] of Object.entries(this.itemEls)) {
      const left = s.cooldowns?.[item] || 0;
      const total = ITEMS[item]?.cooldownMs || 1;
      btn.querySelector('.item-cd').style.width = left > 0 ? `${Math.min(100, left / total * 100)}%` : '0';
      btn.classList.toggle('cooling', left > 0);
      btn.title = left > 0 ? `${ITEMS[item].label} — ${Math.ceil(left / 1000)}s` : ITEMS[item].label;
    }
  }
  /**
   * Radar: north-up, player-centred. entities pre-filtered by caller
   * (hunter only included when a sound event revealed them & not jammed).
   * opts: {player, camYaw, entities:[{x,z,role,state,color}], extraction:[{x,z}], extractionOpen, jammed}
   */
  drawRadar(opts) {
    const c = this.el.radar, g = this.rctx, W = c.width, cx = W / 2, cy = W / 2, R = W / 2 - 4;
    const RANGE = 95, scale = R / RANGE, now = performance.now();
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, 7); g.clip();
    // sweep
    const sweep = (now / 2400) % 1 * Math.PI * 2;
    g.fillStyle = 'rgba(182,240,156,0.05)'; g.fillRect(0, 0, W, W);
    g.strokeStyle = 'rgba(182,240,156,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, cy);
    g.lineTo(cx + Math.sin(sweep) * R, cy - Math.cos(sweep) * R); g.stroke();
    // rings + cross
    g.strokeStyle = 'rgba(182,240,156,0.18)'; g.lineWidth = 1;
    for (const rr of [R / 3, R * 2 / 3, R]) { g.beginPath(); g.arc(cx, cy, rr, 0, 7); g.stroke(); }
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    g.fillStyle = 'rgba(232,245,233,0.75)'; g.font = '700 11px "Chakra Petch",sans-serif'; g.textAlign = 'center';
    g.fillText('N', cx, 14);
    const plot = (x, z) => [cx + (x - opts.player.x) * scale, cy + (z - opts.player.z) * scale];
    const inRange = (x, z) => Math.hypot(x - opts.player.x, z - opts.player.z) <= RANGE;
    // extraction
    for (const z of opts.extraction || []) {
      if (!inRange(z.x, z.z)) { // edge arrow for far extraction
        const a = Math.atan2(z.x - opts.player.x, -(z.z - opts.player.z));
        const ex = cx + Math.sin(a) * (R - 9), ey = cy - Math.cos(a) * (R - 9);
        g.fillStyle = opts.extractionOpen ? '#b6f09c' : 'rgba(182,240,156,0.4)';
        g.beginPath(); g.arc(ex, ey, 4, 0, 7); g.fill();
        continue;
      }
      const [x, y] = plot(z.x, z.z);
      g.strokeStyle = opts.extractionOpen ? '#b6f09c' : 'rgba(182,240,156,0.45)';
      g.lineWidth = 2; g.beginPath(); g.arc(x, y, 8 + Math.sin(now / 300) * 1.6, 0, 7); g.stroke();
      g.fillStyle = '#b6f09c'; g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill();
    }
    // pings (sound / decoy / tag events), fading + expanding
    this.pings = this.pings.filter(p => now - p.at < 3200);
    for (const p of this.pings) {
      if (!inRange(p.x, p.z)) continue;
      const [x, y] = plot(p.x, p.z), age = (now - p.at) / 3200;
      g.strokeStyle = p.type === 'tag' ? `rgba(255,93,93,${1 - age})`
        : p.type === 'decoy' ? `rgba(255,200,87,${1 - age})` : `rgba(255,200,87,${0.85 - age * 0.85})`;
      g.lineWidth = 2; g.beginPath(); g.arc(x, y, 4 + age * 17, 0, 7); g.stroke();
    }
    // entities
    if (!opts.jammed) {
      for (const e of opts.entities || []) {
        if (!inRange(e.x, e.z)) continue;
        const [x, y] = plot(e.x, e.z);
        if (e.state === 'tagged') {
          g.strokeStyle = 'rgba(255,93,93,0.9)'; g.lineWidth = 2;
          g.beginPath(); g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4); g.stroke();
        } else if (e.state === 'escaped') {
          g.fillStyle = 'rgba(182,240,156,0.5)'; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
        } else if (e.role === 'hunter') {
          g.fillStyle = '#ff5d5d'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
          g.strokeStyle = 'rgba(255,93,93,0.6)'; g.beginPath(); g.arc(x, y, 8 + Math.sin(now / 200) * 2, 0, 7); g.stroke();
        } else {
          g.fillStyle = e.color || '#b6f09c'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
        }
      }
    } else {
      g.fillStyle = 'rgba(255,93,93,0.85)'; g.font = '700 12px "Chakra Petch",sans-serif';
      g.fillText('SIGNAL JAMMED', cx, cy + R - 14);
      for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(182,240,156,${Math.random() * 0.25})`; g.fillRect(Math.random() * W, Math.random() * W, 2, 2); }
    }
    // player arrow (camera-relative heading)
    g.save(); g.translate(cx, cy); g.rotate(opts.camYaw || 0);
    g.fillStyle = '#ffffff';
    g.beginPath(); g.moveTo(0, -8); g.lineTo(5.5, 6); g.lineTo(0, 3); g.lineTo(-5.5, 6); g.closePath(); g.fill();
    g.restore();
    g.restore();
  }
}

/** Pooled fading footprint decals + the logic trail the AI hunter follows. */
export class FootprintPool {
  constructor(scene, max = 260) {
    this.max = max; this.trail = []; // {x,z,t,dx,dz,owner}
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(20,26,20,0.85)';
    g.beginPath(); g.ellipse(32, 26, 11, 17, 0, 0, 7); g.fill();
    g.beginPath(); g.ellipse(32, 52, 9, 8, 0, 0, 7); g.fill();
    const tex = new THREE.CanvasTexture(c);
    this.geo = new THREE.PlaneGeometry(0.34, 0.5);
    this.items = [];
    for (let i = 0; i < max; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.04; mesh.visible = false;
      scene.add(mesh);
      this.items.push({ mesh, born: -99, life: 24 });
    }
    this.cursor = 0;
  }
  /** Drop a print. Crouching leaves fainter, shorter-lived prints. */
  add(x, z, yaw, now, { crouch = false, owner = null } = {}) {
    const side = (this.cursor % 2 === 0 ? 1 : -1) * 0.16;
    const px = x + Math.cos(yaw) * side, pz = z - Math.sin(yaw) * side;
    const item = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    item.mesh.position.set(px, 0.04, pz);
    item.mesh.rotation.z = -yaw;
    item.mesh.visible = true;
    item.born = now; item.life = crouch ? 11 : 24; item.baseOpacity = crouch ? 0.32 : 0.62;
    this.trail.push({ x: px, z: pz, t: now, dx: Math.sin(yaw), dz: Math.cos(yaw), owner });
    if (this.trail.length > 600) this.trail.splice(0, this.trail.length - 600);
  }
  update(now) {
    for (const item of this.items) {
      if (!item.mesh.visible) continue;
      const age = now - item.born;
      if (age > item.life) { item.mesh.visible = false; item.mesh.material.opacity = 0; continue; }
      item.mesh.material.opacity = item.baseOpacity * (1 - age / item.life);
    }
    while (this.trail.length && now - this.trail[0].t > 26) this.trail.shift();
  }
  clear() {
    this.trail.length = 0;
    for (const i of this.items) { i.mesh.visible = false; i.mesh.material.opacity = 0; }
  }
}
