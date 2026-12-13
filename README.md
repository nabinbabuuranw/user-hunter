# USER HUNTER — EXTREME

Professional HTML5 multiplayer stealth-hunting game. One Hunter vs up to 9 Runners in a
dark forest-green 3D city: hide, camouflage, listen, tag, escape.

> **Audit note:** no existing USER HUNTER source was found in the workspace, so this is a
> from-scratch build (2026-12-12). Nothing is deployed; run it locally.

## Quick start

```bash
cd ~/workspace/user-hunter
npm install
npm start          # http://localhost:3000  (PORT env to change)
npm test           # 28 tests: unit + socket integration
```

Open `http://localhost:3000` in a desktop or mobile browser. For phones on the same
Wi-Fi, use your computer's LAN IP, e.g. `http://192.168.1.10:3000`.

**Offline mode** needs no server logic — pick *Offline Runner* or *Offline Hunter* in the
menu and play against AI immediately (the page itself is served by the Node server; after
first load the PWA service worker caches the shell + Three.js CDN for offline launches).

## How to play

- **Roles:** 1 Hunter, up to 9 Runners. Hunter is released after an 8s head start.
- **Hunter wins** by tagging (non-lethal capture) every runner. **Runners win** by
  surviving the 5-minute round or reaching an extraction zone (opens in the last 2 minutes).
- **Stealth:** crouch = slower/quieter/harder to spot. Bushes & parks = camouflage.
  Sprinting is loud, leaves footprints, and pings the hunter's radar. Flashlight helps
  you see at night but makes you easier to spot.
- **Items:** Decoy (fake sound ping), Speed Boost, Radar Jammer — cooldowns shown in HUD.

### Controls
| Action | Desktop | Mobile |
|---|---|---|
| Move | WASD / arrows | Virtual joystick |
| Look | Mouse drag / pointer lock | Drag right side |
| Sprint | Shift | SPRINT toggle |
| Crouch | C / Ctrl | CROUCH toggle |
| Tag | E / Space | TAG button |
| Items | 1 / 2 / 3 | ITEM button (cycles) |
| Flashlight | F | LIGHT toggle |

## Modes
- **Offline Runner** — you + 5 AI runners vs adaptive AI hunter (patrol/search/chase,
  hears sprinting, follows footprints, scales with your survival time; 4 difficulties).
- **Offline Hunter** — you hunt 6 AI runners that flee, hide in camo, and run for extraction.
- **Online** — private rooms with 6-char codes, quick matchmaking, up to 10 players,
  server-authoritative movement/rules, reconnection with token (30s grace), host migration.

## Feature matrix (honest)

| System | Status |
|---|---|
| Three.js 3D city (procedural, seeded, shared client/server) | ✅ Implemented |
| Offline AI hunter (state machine, hearing, footprints, adaptive) | ✅ Implemented |
| Offline AI runners (flee/hide/camo/extract) | ✅ Implemented |
| Online multiplayer ≤10, private rooms, matchmaking | ✅ Implemented + integration-tested |
| Server-authoritative movement, speed caps, collision | ✅ Implemented + unit-tested |
| Input validation, rate limiting, anti-cheat checks | ✅ Implemented + unit-tested |
| Reconnection (token, grace), host migration | ✅ Implemented + unit-tested |
| Stealth: crouch, camo zones, sprint noise, flashlight tradeoff | ✅ Implemented |
| Radar, footprints, sound indicators | ✅ Implemented |
| Weather (clear/rain/fog) + day/night affecting detection | ✅ Implemented |
| XP / levels / achievements / leaderboard | ✅ Implemented (localStorage offline, JSON file online) |
| Profiles (name, avatar colour, stats) + inventory items | ✅ Implemented |
| PWA (manifest + service worker) | ✅ Implemented (needs first online load for Three.js CDN) |
| Mobile joystick + desktop controls, quality settings | ✅ Implemented |
| Browser/device playtesting | ⚠️ Not yet — syntax + headless AI sim + socket tests pass; first real browser load still needed |
| Accounts/passwords | ❌ Not implemented — profiles keyed by name |
| Voice chat, spectate camera control, replays | ❌ Not implemented |

## Tech
HTML5/CSS/JS · Three.js 0.160 (CDN import map; if the CDN is unreachable the game shows
a clear error — vendor `three.module.js` locally and edit the import map in
`client/index.html` for a fully offline bundle) · Node.js + Express + Socket.IO ·
shared deterministic city/collision module used by both client rendering and server physics.

See [ARCHITECTURE.md](ARCHITECTURE.md) for module map and protocol.
