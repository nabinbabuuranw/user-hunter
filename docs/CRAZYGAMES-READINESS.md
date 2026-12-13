# USER HUNTER — CrazyGames readiness audit (2026-12-12)

Context: CrazyGames developer welcome email received 2026-12-12 06:12 UTC;
USER HUNTER commissioned 06:17 UTC and delivered locally (28/28 tests) 06:24 UTC.
Nothing here is deployed or submitted — both need the owner's explicit approval.

## What already fits CrazyGames Basic Launch
- Size: client/ + shared/ = ~169 KB, 15 files. Limits: initial download ≤50 MB,
  total ≤250 MB (≤50 MB without SDK), ≤1,500 files. Easily inside.
- Basic Launch: CrazyGames SDK optional, no monetization, basic visual QA, PEGI 12.
  Non-lethal tagging fits PEGI 12.
- No external login, no external ads in the build. English UI present.
- Offline AI modes (Runner/Hunter) need no server logic.

## Blockers in the current build (verified in source, 2026-12-12)
1. **Absolute paths** — 23 references like `/css/style.css`, `/js/main.js`,
   `/shared/constants.js`, `/manifest.json`. CrazyGames requires relative paths only.
   Fix: rewrite to `./…` / `../shared/…` in a packaged copy (keep dev build untouched).
2. **Socket.IO client** — `client/index.html` loads `/socket.io/socket.io.js`, which
   only our Node server serves; it will 404 on CrazyGames static hosting.
   Fix: vendor `socket.io-client` dist file into the package, or drop it in an
   offline-only package.
3. **Three.js from unpkg CDN** — external load; judged by time-to-gameplay (≤20 s).
   Safer: vendor `three.module.js` locally (~1.2 MB, still far under limits).
4. **Multiplayer server** — CrazyGames hosts game files only; online multiplayer
   needs our own publicly hosted Node/Socket.IO server, and `network.js` currently
   connects same-origin (`window.io(...)` with no URL). Needs a configurable
   server URL + a hosting decision (cost/uptime) before online mode can ship there.
5. **Not yet playtested in a real browser/phone** — QA will play it; first real
   browser load + mobile controls check should happen before submission.
6. **Submission assets still needed** — game description + controls metadata,
   cover images and preview video(s) per CrazyGames cover requirements.

## Two routes
- **A. Offline-first Basic Launch (fastest):** package client+shared with relative
  paths, vendored Three.js, online mode hidden/disabled with honest labelling.
  No server hosting needed. Submit for Basic Launch QA after playtest + covers.
- **B. Full multiplayer:** host the Node/Socket.IO server publicly first (owner
  approves provider/cost), point the client at it, vendor socket.io-client,
  then submit; multiplayer games needing a large audience may skip Basic Launch.
  Full Launch later requires CrazyGames SDK (gameplayStart/Stop, mute setting,
  user/data modules, room info/invite links).

## Sources
- CrazyGames docs, Requirements introduction: https://docs.crazygames.com/requirements/intro/
- CrazyGames docs, Multiplayer: https://docs.crazygames.com/requirements/multiplayer/
- Local source: ~/workspace/user-hunter/ (client/, shared/, README.md)
