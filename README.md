# USER HUNTER — EXTREME

Professional HTML5 multiplayer **open-world hide & seek** for **2–10 players**.
One seeker vs up to 9 hiders in a 720×720 m world you can roam anywhere:
downtown towers, pine forest, hills, market stalls, village houses, parkland
and a river with two bridges. Hide, camouflage, listen, catch, escape.

> **Audit note:** no existing USER HUNTER source was found in the workspace, so this is a
> from-scratch build (2026-12-12). Nothing is deployed; run it locally.

## Quick start

```bash
cd ~/workspace/user-hunter
npm install
npm start          # http://localhost:3000  (PORT env to change)
npm test           # 36 tests: unit + socket integration
node scripts/bot-smoke.mjs  # 2-bot hide/seek + 10-player cap smoke test
```

Open `http://localhost:3000` in a desktop or mobile browser. For phones on the same
Wi-Fi, use your computer's LAN IP, e.g. `http://192.168.1.10:3000`.

**Offline mode** needs no server logic — pick *Offline Runner* or *Offline Hunter* in the
menu and play against AI immediately (the page itself is served by the Node server; after
first load the PWA service worker caches the shell + Three.js CDN for offline launches).

## How to play

- **Roles:** 1 seeker, 1–9 hiders (2–10 players total). **Hide phase:** 20 seconds
  where hiders scatter anywhere and the seeker is frozen + blinded (🙈 overlay).
- **Caught hiders join the seekers** — nobody spectates, the hunt snowballs.
- **Seekers win** by catching every hider. **Hiders win** by surviving the
  6-minute seek timer or reaching an extraction ring (4 corners, opens last 90s).
- **Open world:** no invisible walls inside the glowing boundary. Wading the
  river is slow (0.45×); bridges are full speed. Radar only reveals sprinting
  hiders nearby — hiding quietly works.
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
- **Offline Hider** — you + 5 AI hiders vs adaptive AI seeker (patrol/search/chase,
  hears sprinting, follows footprints; caught AI join the seekers; 4 difficulties).
- **Offline Seeker** — blinded 20s, then hunt 6 AI hiders that flee, hide in camo,
  and run for extraction. Caught hiders help you seek.
- **Online** — private rooms with 6-char codes, quick matchmaking, up to 10 players,
  server-authoritative movement/rules, reconnection with token (30s grace), host migration.

## Feature matrix (honest)

| System | Status |
|---|---|
| Three.js 720m open world, 8 zones (procedural, seeded, shared client/server) | ✅ Implemented |
| Hide & seek: 20s blind hide phase, caught hiders become seekers | ✅ Implemented + tested |
| Distance-culled chunked instancing (low-end Android) | ✅ Implemented |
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
