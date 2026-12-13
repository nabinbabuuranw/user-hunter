// USER HUNTER — EXTREME · synthesized WebAudio cues (no external files)
export class GameAudio {
  constructor() {
    this.ctx = null; this.master = null; this.muted = false;
    this._heartTimer = 0; this._stepSide = 1;
  }
  /** Must be called from a user gesture at least once. */
  resume() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  setMuted(m) {
    this.muted = !!m;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
  }
  _tone({ freq = 440, freqEnd = null, dur = 0.15, type = 'sine', vol = 0.3, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master); osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  _noise({ dur = 0.12, vol = 0.2, freq = 900, q = 0.8, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(this.master); src.start(t0);
  }
  click() { this.resume(); this._tone({ freq: 720, freqEnd: 520, dur: 0.07, type: 'triangle', vol: 0.16 }); }
  ready() { this._tone({ freq: 523, dur: 0.12, type: 'triangle', vol: 0.2 }); this._tone({ freq: 784, dur: 0.16, type: 'triangle', vol: 0.2, delay: 0.1 }); }
  tag() { // solid non-lethal "gotcha" thump + chirp
    this._tone({ freq: 180, freqEnd: 60, dur: 0.22, type: 'sine', vol: 0.5 });
    this._noise({ dur: 0.1, vol: 0.25, freq: 1400 });
    this._tone({ freq: 880, freqEnd: 1320, dur: 0.14, type: 'square', vol: 0.08, delay: 0.03 });
  }
  tagged() { this._tone({ freq: 392, freqEnd: 196, dur: 0.45, type: 'sawtooth', vol: 0.14 }); this._noise({ dur: 0.3, vol: 0.12, freq: 500 }); }
  escape() { [523, 659, 784, 1047].forEach((f, i) => this._tone({ freq: f, dur: 0.22, type: 'triangle', vol: 0.22, delay: i * 0.11 })); }
  extractionOpen() { [440, 440, 660].forEach((f, i) => this._tone({ freq: f, dur: 0.18, type: 'square', vol: 0.07, delay: i * 0.16 })); }
  hunterReleased() { this._tone({ freq: 110, freqEnd: 220, dur: 0.7, type: 'sawtooth', vol: 0.12 }); this._tone({ freq: 55, dur: 0.7, type: 'sine', vol: 0.3 }); }
  item() { this._tone({ freq: 990, freqEnd: 1480, dur: 0.12, type: 'sine', vol: 0.16 }); }
  decoy() { this._noise({ dur: 0.25, vol: 0.3, freq: 700 }); this._noise({ dur: 0.2, vol: 0.22, freq: 650, delay: 0.28 }); }
  jammer() { this._tone({ freq: 1400, freqEnd: 300, dur: 0.4, type: 'sawtooth', vol: 0.06 }); }
  error() { this._tone({ freq: 220, freqEnd: 180, dur: 0.18, type: 'square', vol: 0.1 }); }
  win() { [392, 523, 659, 784].forEach((f, i) => this._tone({ freq: f, dur: 0.3, type: 'triangle', vol: 0.22, delay: i * 0.13 })); }
  lose() { [330, 294, 247, 196].forEach((f, i) => this._tone({ freq: f, dur: 0.32, type: 'triangle', vol: 0.18, delay: i * 0.15 })); }
  /** Footstep; volume by movement state (crouch near-silent, sprint loud). */
  footstep(state) {
    const vol = state === 'sprint' ? 0.22 : state === 'crouch' ? 0.035 : 0.1;
    this._stepSide *= -1;
    this._noise({ dur: 0.07, vol, freq: state === 'sprint' ? 520 : 420, q: 0.6 });
  }
  /** Call every frame with 0..1 proximity; beats faster/louder as hunter nears. */
  heartbeat(dt, intensity) {
    if (intensity <= 0.02 || !this.ctx || this.muted) { this._heartTimer = 0; return; }
    this._heartTimer -= dt;
    if (this._heartTimer <= 0) {
      const vol = 0.12 + intensity * 0.4;
      this._tone({ freq: 58, freqEnd: 40, dur: 0.14, type: 'sine', vol });
      this._tone({ freq: 52, freqEnd: 38, dur: 0.12, type: 'sine', vol: vol * 0.7, delay: 0.16 });
      this._heartTimer = 1.15 - intensity * 0.65; // ~52→120 bpm
    }
  }
}
