// USER HUNTER — EXTREME · Socket.IO client wrapper (exact wire protocol)
// Emit: profile:register, room:create, room:join, match:quick, room:ready,
//       game:start, player:input, player:tag, player:item, room:rejoin, room:leave
// Listen: profile:data, room:joined, room:state, game:started, game:state,
//         game:event, game:over, error:msg
const REJOIN_KEY = 'uh_rejoin';

export class Network {
  /** handlers: {onProfile,onRoomJoined,onRoomState,onGameStarted,onGameState,
   *             onGameEvent,onGameOver,onError,onConnect,onDisconnect} */
  constructor(handlers = {}) {
    this.h = handlers;
    this.socket = null;
    this.seq = 0;
    this.code = null; this.youId = null; this.token = null; this.hostId = null;
    this._lastInputAt = 0; this._pendingInput = null;
    this.snapshots = []; // interpolation buffer {t, state}
  }
  get connected() { return !!this.socket?.connected; }
  connect() {
    if (this.socket) { if (!this.socket.connected) this.socket.connect(); return true; }
    if (typeof window.io !== 'function') {
      this.h.onError?.({ message: 'Online unavailable: socket client failed to load. Offline modes still work.' });
      return false;
    }
    // Server URL: same-origin by default (Render serves client + socket).
    // Override for packaged builds (e.g. CrazyGames) via ?server=<url> or
    // window.UH_SERVER_URL set before this module loads.
    const serverUrl = new URLSearchParams(location.search).get('server') || window.UH_SERVER_URL || undefined;
    this.socket = window.io(serverUrl, { transports: ['websocket', 'polling'], reconnectionAttempts: 12, timeout: 30000 });
    const s = this.socket;
    s.on('connect', () => {
      this.h.onConnect?.();
      // automatic rejoin after a drop, if we were in a room
      const saved = this._savedRejoin();
      if (saved && this.code === saved.code && this._wantRejoin) {
        s.emit('room:rejoin', { code: saved.code, token: saved.token });
      }
    });
    s.on('disconnect', (reason) => this.h.onDisconnect?.(reason));
    s.on('connect_error', () => this.h.onError?.({ message: 'Could not reach the game server. Check your connection — offline modes still work.' }));
    s.on('profile:data', d => this.h.onProfile?.(d));
    s.on('room:joined', d => {
      this.code = d.code; this.youId = d.youId; this.token = d.token; this.hostId = d.hostId;
      this._wantRejoin = true;
      try { localStorage.setItem(REJOIN_KEY, JSON.stringify({ code: d.code, token: d.token })); } catch { /* private mode */ }
      this.h.onRoomJoined?.(d);
    });
    s.on('room:state', d => { this.hostId = d.hostId; this.code = d.code || this.code; this.h.onRoomState?.(d); });
    s.on('game:started', d => { this.snapshots.length = 0; this.h.onGameStarted?.(d); });
    s.on('game:state', d => {
      this.snapshots.push({ t: performance.now(), state: d });
      if (this.snapshots.length > 30) this.snapshots.shift();
      this.h.onGameState?.(d);
    });
    s.on('game:event', d => this.h.onGameEvent?.(d));
    s.on('game:over', d => this.h.onGameOver?.(d));
    s.on('error:msg', d => this.h.onError?.(d));
    return true;
  }
  _savedRejoin() {
    try { return JSON.parse(localStorage.getItem(REJOIN_KEY) || 'null'); } catch { return null; }
  }
  /** Try to rejoin a previous room (e.g. after page reload). Returns true if attempted. */
  tryRejoin() {
    const saved = this._savedRejoin();
    if (!saved?.code || !saved?.token) return false;
    if (!this.connect()) return false;
    this.code = saved.code; this._wantRejoin = true;
    if (this.connected) this.socket.emit('room:rejoin', { code: saved.code, token: saved.token });
    return true;
  }
  register(profile) { this.connect(); this.socket?.emit('profile:register', { name: profile.name, color: profile.color }); }
  createRoom(profile) { this.connect(); this.socket?.emit('room:create', { name: profile.name, color: profile.color }); }
  joinRoom(code, profile) {
    this.connect();
    this.socket?.emit('room:join', { code: String(code || '').trim().toUpperCase(), name: profile.name, color: profile.color });
  }
  quickMatch(profile) { this.connect(); this.socket?.emit('match:quick', { name: profile.name, color: profile.color }); }
  setReady(ready) { this.socket?.emit('room:ready', { ready: !!ready }); }
  startGame() { this.socket?.emit('game:start'); }
  leaveRoom() {
    this._wantRejoin = false;
    this.socket?.emit('room:leave');
    this.code = null; this.youId = null; this.token = null;
    try { localStorage.removeItem(REJOIN_KEY); } catch { /* ignore */ }
  }
  /** Input at ~20Hz; call every frame, extras are coalesced. */
  sendInput(input) {
    if (!this.connected) return;
    const now = performance.now();
    this._pendingInput = input;
    if (now - this._lastInputAt < 50) return;
    this._lastInputAt = now;
    const i = this._pendingInput; this._pendingInput = null;
    this.socket.emit('player:input', {
      seq: ++this.seq,
      dx: clamp(i.dx), dz: clamp(i.dz),
      sprint: !!i.sprint, crouch: !!i.crouch,
      yaw: i.yaw || 0, flashlight: !!i.flashlight,
    });
  }
  tag() { this.socket?.emit('player:tag'); }
  useItem(item) { this.socket?.emit('player:item', { item }); }
  /** Latest authoritative state + interpolation sample time. */
  latestState() { return this.snapshots[this.snapshots.length - 1]?.state || null; }
}
function clamp(v) { return Math.max(-1, Math.min(1, Number(v) || 0)); }
