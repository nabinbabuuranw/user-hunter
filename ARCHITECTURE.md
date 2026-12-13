# USER HUNTER — EXTREME · Architecture

## Layout
```
user-hunter/
  package.json            type:module; express + socket.io (+client for tests)
  shared/
    constants.js          speeds, detection, XP, items, colours (single source of truth)
    city.js               seeded 720m open world (8 zones, river/bridges) + collide()/LOS/camo/terrain — BOTH
                          client rendering and server collision, so physics always match
  server/
    index.js              Express static (client at /, shared at /shared) + Socket.IO,
                          20Hz authoritative tick, startServer() export for tests
    rooms.js              RoomManager: codes, matchmaking, host migration, reconnect tokens
    game.js               GameRoom hide & seek: hide phase, catch=convert to seeker, extraction, XP
    validation.js         name/colour sanitising, input clamping, rate limiter, anti-cheat
    profiles.js           JSON persistence, XP/levels/achievements/leaderboard
  client/
    index.html            screens + HUD + mobile controls, Three.js import map (CDN)
    css/style.css         tactical forest-green/lime identity, responsive HUD
    js/main.js            app state machine, online session (prediction + reconciliation)
    js/city3d.js          instanced Three.js city, extraction rings, quality scaling
    js/player.js          input (keys/mouse/touch joystick), chase camera, avatars, interp
    js/ai.js              hunter + runner AI, A* grid pathing, adaptive difficulty
    js/hud.js             radar, detection meter, footprints pool, event feed
    js/weather.js         day/night cycle, rain/fog, vision ranges
    js/audio.js           synthesized WebAudio cues (no audio files)
    js/network.js         Socket.IO wrapper, 20Hz input, token rejoin
    js/offline.js         full offline game loop mirroring server rules
    manifest.json, sw.js  PWA shell cache (Socket.IO never cached)
  tests/                  node:test — game, rooms, validation, hide-seek, socket integration (36 tests)
  scripts/bot-smoke.mjs   2-bot hide/seek + 10-player cap smoke test
```

## Authority model
Clients send *intent* only (`player:input` direction + state flags, `player:tag`,
`player:item`). The server integrates movement at 20Hz with role/state speed caps,
resolves building collision, validates tag range/cooldown and item cooldowns, owns the
round timer, extraction unlock, weather/time, scoring and XP. Clients predict locally
and reconcile against `game:state` snapshots; remote players are interpolated.

## Protocol
Client→Server: `profile:register`, `room:create`, `room:join`, `match:quick`,
`room:ready`, `game:start` (host), `player:input`, `player:tag`, `player:item`,
`room:rejoin {code, token}`, `room:leave`.
Server→Client: `profile:data`, `room:joined {code, youId, token, hostId}`, `room:state`,
`game:started`, `game:state` (20Hz), `game:event` (tag/escape/sound/item/decoy/
hunterReleased/extractionOpen), `game:over {winner, results, leaderboard}`, `error:msg`.

## Security / anti-cheat
Name/colour sanitisation, unit-clamped input vectors, per-socket token-bucket rate limits
(input + actions), server-side speed caps make teleport/speed hacks ineffective,
constant-time reconnect-token comparison, room codes from an unambiguous alphabet,
host-only game start, max 10 players/room. Profiles are name-keyed (no passwords) —
add real auth before any public deployment.

## Performance (low-end Android)
Instanced buildings/trees/props, canvas-generated textures (no image downloads),
pixelRatio capped by quality (1 / 1.5 / 2), shadows only on High, pooled rain +
footprints, fog-limited draw distance, delta-time movement, 20Hz server tick with
client interpolation, lazy scene construction per match.

## Known limits
Three.js loads from CDN on first run (then PWA-cached); vendor it locally for a fully
offline bundle. Online detection meter is a proximity approximation (server does not
broadcast awareness). Not yet playtested in a real browser/device.
