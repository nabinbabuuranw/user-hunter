// USER HUNTER — EXTREME · avatars, input, local controller, remote interpolation
import * as THREE from 'three';
import { collide, terrainFactor } from '/shared/city.js';
import { SPEEDS, PLAYER_RADIUS } from '/shared/constants.js';

function nameSprite(name, color, role) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = '700 30px "Chakra Petch", sans-serif'; g.textAlign = 'center';
  g.shadowColor = 'rgba(0,0,0,0.9)'; g.shadowBlur = 8;
  g.fillStyle = role === 'hunter' ? '#ff8a8a' : color;
  g.fillText((role === 'hunter' ? '👁 ' : '') + name, 128, 40);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  spr.scale.set(3.4, 0.85, 1); spr.position.y = 2.55;
  return spr;
}

/**
 * Build an operative avatar. Returns group with userData parts for animation.
 * Entity shape used across the client:
 * {id,name,color,role,state,x,z,yaw,crouch,sprint,flashlight,jammed,mesh}
 */
export function createAvatar(entity, { isLocal = false } = {}) {
  const group = new THREE.Group();
  const suit = new THREE.Color(entity.color || '#b6f09c');
  const isHunter = entity.role === 'hunter';
  const bodyMat = new THREE.MeshStandardMaterial({ color: suit, roughness: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a2b20, roughness: 0.8 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.72, 6, 14), bodyMat);
  body.position.y = 0.95; body.castShadow = true;
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.16, 14), darkMat);
  belt.position.y = 0.82;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 14),
    new THREE.MeshStandardMaterial({ color: 0xd9b48f, roughness: 0.7 }));
  head.position.y = 1.78; head.castShadow = true;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.29, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    new THREE.MeshStandardMaterial({ color: isHunter ? 0x5c2323 : 0x223d2b, roughness: 0.8 }));
  cap.position.y = 1.82;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.11, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x0c1410, emissive: isHunter ? 0xff5d5d : 0xb6f09c, emissiveIntensity: 1.6 }));
  visor.position.set(0, 1.8, 0.25);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.24), darkMat);
  pack.position.set(0, 1.15, -0.4); pack.castShadow = true;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.09, 0.26),
    new THREE.MeshStandardMaterial({ color: suit, emissive: suit, emissiveIntensity: 0.7 }));
  stripe.position.set(0, 1.32, -0.4);

  const mkLimb = (x, y, len, r, mat) => {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    const limb = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat);
    limb.position.y = -(len / 2 + r); limb.castShadow = true;
    pivot.add(limb); return pivot;
  };
  const armL = mkLimb(-0.46, 1.42, 0.5, 0.11, bodyMat);
  const armR = mkLimb(0.46, 1.42, 0.5, 0.11, bodyMat);
  const legL = mkLimb(-0.18, 0.72, 0.48, 0.14, darkMat);
  const legR = mkLimb(0.18, 0.72, 0.48, 0.14, darkMat);

  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.66, 32),
    new THREE.MeshBasicMaterial({ color: isHunter ? 0xff5d5d : suit, transparent: true, opacity: isLocal ? 0.95 : 0.55, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05;

  // flashlight: real spotlight only for the local player (perf), cone mesh for others
  let light = null;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(2.6, 11, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide }));
  cone.rotation.x = Math.PI / 2 + 0.1; cone.position.set(0, 1.55, 5.6); cone.visible = false;
  if (isLocal) {
    light = new THREE.SpotLight(0xfff3c4, 0, 34, 0.46, 0.45, 1.1);
    light.position.set(0, 1.7, 0.3);
    light.target.position.set(0, 0.6, 14);
    group.add(light, light.target);
  }

  const label = nameSprite(entity.name || 'OP', entity.color || '#b6f09c', entity.role);
  if (isLocal) label.visible = false;
  group.add(body, belt, head, cap, visor, pack, stripe, armL, armR, legL, legR, ring, cone, label);
  group.position.set(entity.x || 0, 0, entity.z || 0);
  group.userData = { body, head, armL, armR, legL, legR, ring, cone, light, label, phase: Math.random() * 6, bodyMat };
  return group;
}

/** Animate an avatar from entity state; dt seconds, speed m/s. */
export function animateAvatar(entity, dt, speed) {
  const m = entity.mesh; if (!m) return;
  const u = m.userData;
  m.position.set(entity.x, 0, entity.z);
  m.rotation.y = entity.yaw || 0;
  const moving = speed > 0.4;
  u.phase += dt * (moving ? speed * 1.9 : 1.6);
  const swing = moving ? Math.min(0.85, speed * 0.11) : 0.03;
  const s = Math.sin(u.phase) * swing;
  u.armL.rotation.x = s; u.armR.rotation.x = -s;
  u.legL.rotation.x = -s * 0.9; u.legR.rotation.x = s * 0.9;
  const crouchY = entity.crouch ? -0.42 : 0;
  m.position.y += crouchY + (moving ? Math.abs(Math.sin(u.phase)) * 0.06 : Math.sin(u.phase) * 0.015);
  m.rotation.x = entity.crouch ? 0.34 : (entity.sprint && moving ? 0.14 : 0);
  u.cone.visible = !!entity.flashlight;
  if (u.light) u.light.intensity = entity.flashlight ? 260 : 0;
  const out = entity.state === 'captured' || entity.state === 'tagged' || entity.state === 'escaped';
  m.visible = entity.state !== 'escaped';
  u.bodyMat.transparent = out; u.bodyMat.opacity = out ? 0.35 : 1;
  u.label.visible = !out && u.label.visible !== false ? u.label.visible : false;
  if (entity.state === 'tagged') { m.rotation.x = -0.5; m.position.y = -0.25; }
}

/** Speed for an entity given role/state/boost. */
export function entitySpeed(e, boostFactor = 1) {
  if (e.crouch) return SPEEDS.crouch * boostFactor;
  if (e.sprint) return (e.role === 'hunter' ? SPEEDS.hunterSprint : SPEEDS.sprint) * boostFactor;
  return (e.role === 'hunter' ? SPEEDS.hunterWalk : SPEEDS.walk) * boostFactor;
}

/** Move entity by direction (dx,dz need not be normalised) with collision slide. */
export function moveEntity(e, dx, dz, dt, buildings, boostFactor = 1) {
  const len = Math.hypot(dx, dz);
  if (len < 0.001 || dt <= 0) return 0;
  const mag = Math.min(1, len);
  const sp = entitySpeed(e, boostFactor) * mag * terrainFactor(e); // river wading is slow
  const nx = e.x + (dx / len) * sp * dt;
  const nz = e.z + (dz / len) * sp * dt;
  const fixed = collide({ x: nx, z: nz }, PLAYER_RADIUS, buildings);
  const moved = Math.hypot(fixed.x - e.x, fixed.z - e.z);
  e.x = fixed.x; e.z = fixed.z;
  // face movement smoothly unless the caller drives yaw (local player)
  if (!e.lockYaw) {
    const target = Math.atan2(dx, dz);
    let d = target - (e.yaw || 0);
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    e.yaw = (e.yaw || 0) + d * Math.min(1, dt * 10);
  }
  return dt > 0 ? moved / dt : 0;
}

/** Smooth third-person camera behind the local player. */
export class ChaseCamera {
  constructor(camera) { this.camera = camera; this.pos = new THREE.Vector3(0, 18, 24); this.shake = 0; }
  update(dt, target, camYaw, camPitch, buildings) {
    const dist = 10.5, height = 3.2 + camPitch * 6;
    const desired = new THREE.Vector3(
      target.x - Math.sin(camYaw) * dist * Math.cos(camPitch * 0.6),
      height,
      target.z - Math.cos(camYaw) * dist * Math.cos(camPitch * 0.6));
    // pull camera out of buildings (simple: raise if inside an AABB)
    for (const b of buildings) {
      if (Math.abs(desired.x - b.x) < b.w / 2 + 0.6 && Math.abs(desired.z - b.z) < b.d / 2 + 0.6 && desired.y < b.h)
        desired.y = b.h + 2.5;
    }
    const k = 1 - Math.exp(-dt * 6);
    this.pos.lerp(desired, k);
    this.camera.position.copy(this.pos);
    if (this.shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-dt * 7);
    }
    this.camera.lookAt(target.x + Math.sin(camYaw) * 3, 1.7, target.z + Math.cos(camYaw) * 3);
  }
  snap(target, camYaw) {
    this.pos.set(target.x - Math.sin(camYaw) * 10.5, 5, target.z - Math.cos(camYaw) * 10.5);
  }
}

/**
 * Unified keyboard / mouse / touch input.
 * state: {dx,dz} world-space move dir, sprint, crouch, flashlight,
 *        camYaw, camPitch; actions queue: 'tag' | 'decoy' | 'boost' | 'jammer' | 'pause'
 */
export class InputController {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.joy = { x: 0, y: 0, active: false };
    this.touch = { sprint: false, crouch: false, flashlight: false };
    this.flashlight = false; this.crouchToggle = false;
    this.camYaw = 0; this.camPitch = 0.32; this.sensitivity = 1;
    this.actions = [];
    this.enabled = false;
    this._drag = null; this._lookTouch = null;
    this._bindKeyboard(); this._bindPointer(); this._bindTouchUI();
  }
  setEnabled(on) {
    this.enabled = on;
    if (!on) { this.keys.clear(); this.joy.x = this.joy.y = 0; this.joy.active = false; }
  }
  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(k);
      if (k === 'f') { this.flashlight = !this.flashlight; this.touch.flashlight = this.flashlight; this._syncToggleButtons(); }
      if (k === 'c') { this.crouchToggle = !this.crouchToggle; this.touch.crouch = this.crouchToggle; this._syncToggleButtons(); }
      if (k === 'e' || k === ' ') this.actions.push('tag');
      if (k === '1') this.actions.push('decoy');
      if (k === '2') this.actions.push('boost');
      if (k === '3') this.actions.push('jammer');
      if (k === 'escape') this.actions.push('pause');
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }
  _bindPointer() {
    const el = this.canvas;
    el.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.pointerType === 'touch') return;
      // click canvas for pointer-lock look; drag also works without it
      if (document.pointerLockElement !== el && e.button === 0) {
        try { const r = el.requestPointerLock?.(); if (r?.catch) r.catch(() => {}); } catch { /* drag-look still works */ }
      }
      this._drag = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.enabled) return;
      let mx = 0, my = 0;
      if (document.pointerLockElement === el) { mx = e.movementX; my = e.movementY; }
      else if (this._drag) { mx = e.clientX - this._drag.x; my = e.clientY - this._drag.y; this._drag = { x: e.clientX, y: e.clientY }; }
      else return;
      this.camYaw -= mx * 0.0032 * this.sensitivity;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + my * 0.0026 * this.sensitivity, -0.12, 1.05);
    });
    window.addEventListener('pointerup', () => { this._drag = null; });
    // touch look: drag anywhere on canvas (joystick/buttons are separate elements)
    el.addEventListener('touchstart', (e) => {
      if (!this.enabled) return;
      const t = e.changedTouches[0];
      this._lookTouch = { id: t.identifier, x: t.clientX, y: t.clientY };
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!this.enabled || !this._lookTouch) return;
      for (const t of e.changedTouches) {
        if (t.identifier !== this._lookTouch.id) continue;
        this.camYaw -= (t.clientX - this._lookTouch.x) * 0.006 * this.sensitivity;
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + (t.clientY - this._lookTouch.y) * 0.005 * this.sensitivity, -0.12, 1.05);
        this._lookTouch.x = t.clientX; this._lookTouch.y = t.clientY;
      }
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchend', () => { this._lookTouch = null; });
  }
  _bindTouchUI() {
    const joy = document.getElementById('joystick');
    const knob = document.getElementById('joystick-knob');
    if (!joy || !knob) return;
    let joyId = null;
    const setKnob = (dx, dy) => { knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
    const handle = (t) => {
      const r = joy.getBoundingClientRect();
      let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
      const max = r.width / 2 - 8, len = Math.hypot(dx, dy);
      if (len > max) { dx = dx / len * max; dy = dy / len * max; }
      this.joy.x = dx / max; this.joy.y = dy / max; this.joy.active = len > 6;
      setKnob(dx, dy);
    };
    joy.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; joyId = t.identifier; handle(t); }, { passive: false });
    joy.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === joyId) handle(t);
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) if (t.identifier === joyId) {
        joyId = null; this.joy.x = this.joy.y = 0; this.joy.active = false; setKnob(0, 0);
      }
    };
    joy.addEventListener('touchend', end); joy.addEventListener('touchcancel', end);

    const bindBtn = (id, fn) => {
      const b = document.getElementById(id); if (!b) return;
      b.addEventListener('touchstart', (e) => { e.preventDefault(); if (this.enabled) fn(b); }, { passive: false });
      b.addEventListener('click', () => { if (this.enabled) fn(b); });
    };
    bindBtn('m-tag', () => this.actions.push('tag'));
    bindBtn('m-item', () => this.actions.push('cycle-item'));
    bindBtn('m-sprint', (b) => { this.touch.sprint = !this.touch.sprint; b.classList.toggle('on', this.touch.sprint); });
    bindBtn('m-crouch', (b) => { this.touch.crouch = !this.touch.crouch; this.crouchToggle = this.touch.crouch; b.classList.toggle('on', this.touch.crouch); });
    bindBtn('m-flash', (b) => { this.touch.flashlight = !this.touch.flashlight; this.flashlight = this.touch.flashlight; b.classList.toggle('on', this.touch.flashlight); });
  }
  _syncToggleButtons() {
    document.getElementById('m-crouch')?.classList.toggle('on', this.touch.crouch);
    document.getElementById('m-flash')?.classList.toggle('on', this.touch.flashlight);
  }
  /** Current input snapshot; dx/dz are world-space (camera-relative). */
  sample() {
    let fx = 0, fz = 0; // forward / strafe in camera space
    if (this.keys.has('w') || this.keys.has('arrowup')) fz += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) fz -= 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) fx -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) fx += 1;
    if (this.joy.active) { fx += this.joy.x; fz -= this.joy.y; }
    const sin = Math.sin(this.camYaw), cos = Math.cos(this.camYaw);
    // forward vector = (sin, cos); right vector = (cos, -sin)... in xz with yaw=atan2(x,z)
    const dx = sin * fz + cos * fx;
    const dz = cos * fz - sin * fx;
    const sprint = this.keys.has('shift') || this.touch.sprint;
    const crouch = this.crouchToggle || this.keys.has('control');
    return {
      dx, dz, sprint: sprint && !crouch, crouch,
      flashlight: this.flashlight, yaw: this.camYaw,
      moving: Math.hypot(dx, dz) > 0.08,
    };
  }
  drainActions() { const a = this.actions; this.actions = []; return a; }
}

/** Remote player with snapshot interpolation (online). */
export class RemotePlayer {
  constructor(entity) {
    this.entity = entity;
    this.buffer = []; // {t,x,z,yaw}
    this.speed = 0;
  }
  push(t, s) {
    this.buffer.push({ t, x: s.x, z: s.z, yaw: s.yaw });
    if (this.buffer.length > 24) this.buffer.shift();
    Object.assign(this.entity, {
      role: s.role ?? this.entity.role, state: s.state ?? this.entity.state,
      crouch: !!s.crouch, sprint: !!s.sprint, flashlight: !!s.flashlight, jammed: !!s.jammed,
    });
  }
  /** Sample ~120ms in the past for smooth motion. */
  update(nowMs, dt) {
    const e = this.entity, renderT = nowMs - 120;
    const b = this.buffer;
    if (!b.length) return;
    let a = b[0], c = b[b.length - 1];
    for (let i = 0; i < b.length - 1; i++) if (b[i].t <= renderT && b[i + 1].t >= renderT) { a = b[i]; c = b[i + 1]; break; }
    if (renderT >= c.t) { // extrapolate briefly, then hold
      const prev = b[b.length - 2];
      if (prev && renderT - c.t < 180 && c.t > prev.t) {
        const vx = (c.x - prev.x) / (c.t - prev.t), vz = (c.z - prev.z) / (c.t - prev.t);
        e.x = c.x + vx * (renderT - c.t); e.z = c.z + vz * (renderT - c.t);
      } else { e.x = c.x; e.z = c.z; }
      e.yaw = c.yaw;
    } else {
      const span = Math.max(1, c.t - a.t), k = THREE.MathUtils.clamp((renderT - a.t) / span, 0, 1);
      e.x = a.x + (c.x - a.x) * k; e.z = a.z + (c.z - a.z) * k;
      let d = c.yaw - a.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      e.yaw = a.yaw + d * k;
    }
    this.speed = dt > 0 ? Math.hypot(e.x - (this._px ?? e.x), e.z - (this._pz ?? e.z)) / dt : 0;
    this._px = e.x; this._pz = e.z;
  }
}
