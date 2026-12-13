// USER HUNTER — EXTREME · day/night cycle + weather (clear / rain / fog)
import * as THREE from 'three';
import { DETECTION } from '/shared/constants.js';

const SKY = {
  day: new THREE.Color(0x9fc7b8), dusk: new THREE.Color(0x3d5a4a),
  night: new THREE.Color(0x07130d), fogDay: new THREE.Color(0x8fae9c), rain: new THREE.Color(0x51665c),
};
const RAIN_MAX = 3500;

export class WeatherSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {object} cityScene CityScene (for sun/hemi/lamp materials)
   */
  constructor(scene, cityScene) {
    this.scene = scene; this.city = cityScene;
    this.weather = 'clear';           // 'clear' | 'rain' | 'fog'
    this.timeOfDay = 0.35;            // 0..1, 0.25=sunrise 0.5=noon 0.75=sunset
    this.cycleSeconds = 720;          // full day length; round sees a shift
    this.quality = 'med';
    this._buildRain();
    this.apply(0);
  }
  setWeather(w) { if (['clear', 'rain', 'fog'].includes(w)) { this.weather = w; this.apply(0); } }
  setTimeOfDay(t) { this.timeOfDay = ((t % 1) + 1) % 1; this.apply(0); }
  setQuality(q) { this.quality = q; this._rainCount(); }
  get isNight() { const t = this.timeOfDay; return t < 0.23 || t > 0.77; }
  get label() {
    const t = this.timeOfDay;
    const phase = t < 0.23 || t > 0.77 ? 'NIGHT' : (t < 0.32 || t > 0.68) ? 'DUSK' : 'DAY';
    return `${this.weather.toUpperCase()} · ${phase}`;
  }
  /** Hunter base vision range under current conditions (metres). */
  visionRange() {
    if (this.weather === 'fog') return DETECTION.hunterVisionFog;
    if (this.weather === 'rain') return DETECTION.hunterVisionRain;
    return this.isNight ? DETECTION.hunterVisionNight : DETECTION.hunterVisionDay;
  }
  _buildRain() {
    const pos = new Float32Array(RAIN_MAX * 3);
    this._rainBox = 60;
    for (let i = 0; i < RAIN_MAX; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this._rainBox;
      pos[i * 3 + 1] = Math.random() * 30;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this._rainBox;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xbfe3d8, size: 0.14, transparent: true, opacity: 0.55, depthWrite: false });
    this.rain = new THREE.Points(geo, mat);
    this.rain.frustumCulled = false; this.rain.visible = false;
    this.scene.add(this.rain);
    this._rainCount();
  }
  _rainCount() {
    const n = this.quality === 'low' ? 700 : this.quality === 'high' ? RAIN_MAX : 1800;
    this.rain.geometry.setDrawRange(0, n);
    this._rainActive = n;
  }
  /** Advance clock + rain; centre rain on the player. */
  update(dt, focus) {
    this.timeOfDay = (this.timeOfDay + dt / this.cycleSeconds) % 1;
    this.apply(dt);
    if (this.weather === 'rain') {
      this.rain.visible = true;
      const p = this.rain.geometry.attributes.position, arr = p.array;
      const fall = 26 * dt, drift = 4 * dt;
      for (let i = 0; i < this._rainActive; i++) {
        let y = arr[i * 3 + 1] - fall;
        if (y < 0) y += 30;
        arr[i * 3 + 1] = y;
        arr[i * 3] += drift; if (arr[i * 3] > this._rainBox / 2) arr[i * 3] -= this._rainBox;
      }
      p.needsUpdate = true;
      if (focus) this.rain.position.set(focus.x, 0, focus.z);
    } else this.rain.visible = false;
  }
  apply() {
    const t = this.timeOfDay;
    const sunAngle = (t - 0.25) * Math.PI * 2;         // sunrise→sunset arc
    const elev = Math.sin(sunAngle);                    // -1..1
    const dayF = THREE.MathUtils.clamp(elev * 1.6 + 0.25, 0, 1);
    const sky = SKY.night.clone().lerp(SKY.day, dayF);
    if (dayF > 0.05 && dayF < 0.75) sky.lerp(SKY.dusk, 0.35);
    if (this.weather === 'rain') sky.lerp(SKY.rain, 0.55);
    if (this.weather === 'fog') sky.lerp(SKY.fogDay, 0.45 + dayF * 0.3);
    this.scene.background = sky;
    const fogDensity = this.weather === 'fog' ? 0.016 : this.weather === 'rain' ? 0.006 : 0.0021; // tuned for 720m world
    if (!this.scene.fog) this.scene.fog = new THREE.FogExp2(sky.getHex(), fogDensity);
    this.scene.fog.color.copy(sky); this.scene.fog.density = fogDensity;

    const sun = this.city.sun, hemi = this.city.hemi;
    const az = sunAngle;
    this._sunDir = new THREE.Vector3(Math.cos(az) * 0.7, Math.max(elev, -0.25), 0.45).normalize();
    sun.intensity = this.weather === 'clear' ? 0.15 + dayF * 2.1 : 0.1 + dayF * 1.1;
    sun.color.setHSL(0.1, 0.55 * (1 - dayF) + 0.08, 0.62 + dayF * 0.18);
    hemi.intensity = 0.22 + dayF * 0.75;
    hemi.color.copy(sky).lerp(new THREE.Color(0xffffff), 0.35);
    // lamps + window glow come alive at night / in fog
    const lampOn = THREE.MathUtils.clamp(1 - dayF * 1.7, 0, 1) + (this.weather === 'fog' ? 0.35 : 0);
    if (this.city.lampMat) this.city.lampMat.emissiveIntensity = 0.15 + Math.min(1, lampOn) * 2.4;
    if (this.city.windowMat) this.city.windowMat.emissiveIntensity = 0.25 + (1 - dayF) * 1.15;
    this.dayFactor = dayF;
  }
  /** Keep the shadow camera glued to the action. */
  followSun(focus) {
    if (!focus || !this._sunDir) return;
    const sun = this.city.sun;
    sun.position.copy(focus).addScaledVector(this._sunDir, 90);
    sun.target.position.copy(focus); sun.target.updateMatrixWorld();
  }
}
