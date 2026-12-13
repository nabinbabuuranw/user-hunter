# USER HUNTER — Multiplayer server hosting plan (2026-12-13)

Owner chose route B (full multiplayer) on 2026-12-13. **Nothing deployed yet —
deployment needs his explicit approval of provider. No purchases.**

## Server facts (verified in source)
- Node ≥18, Express + Socket.IO 4.7, `npm start` → `node server/index.js`.
- Already reads `process.env.PORT` (default 3000) — PaaS-ready.
- Socket.IO CORS already `origin: true` (any origin) — CrazyGames iframe can connect.
- Serves client at `/`, shared at `/shared`, health at `/health` ({ok, rooms}).
- Profiles persist to `server/data/profiles.json` on local disk — **ephemeral on
  free PaaS** (lost on restart/redeploy/sleep-wake cycles may reset). Acceptable
  for launch; real persistence needs a DB later.
- Rooms/game state in memory — single instance only (no horizontal scaling
  without Redis adapter). Fine for launch scale (≤10 players/room).

## Provider comparison (checked 2026-12-13)
| Provider | Persistent WebSocket | Free tier | Sleep / cold start | Region near Nepal | Verdict |
|---|---|---|---|---|---|
| **Render** (already connected) | Yes | Free web service, 512MB/0.1CPU, 750 instance-hrs/mo per workspace | Sleeps after 15 min no inbound traffic (WS messages count as activity); wake ~1 min with loading page | Singapore region available | **Recommended** |
| Railway | Yes | Free = $1 usage/mo (sleeps 5–10 min idle); trial $5/30 days | Sleep on free; Hobby $5/mo always-on | Singapore | Free credit too small for always-on; $5/mo if paid |
| Fly.io | Yes | $1 one-time, $5/mo credit only with card added | Machines autostop/autostart, fast wake | Singapore (sin) | Needs card; usage-billed |
| Koyeb | Yes | Free instance exists but **new signups must buy Pro $29/mo** (Feb 2026 Mistral acquisition) | Scale-to-zero 1h, wake 1–5s | Frankfurt/Washington only | Out for new account |
| Cloudflare Workers/Pages | Not Socket.IO-native | Workers free 100k req/day; Durable Objects on free plan (SQLite) | No sleep | Edge global | Requires rewriting server to Workers+DO WebSockets — big work, later option |
| Vercel / Netlify | No persistent WS server (serverless functions) | — | — | — | Out without rewrite |
| Firebase | No Node WS server (Realtime DB/Firestore sync model) | Spark free | — | — | Out without rewrite |

Sources (Dec 2026 checks): Render free docs via render.com articles;
Railway/Koyeb/Fly figures from Dec 2026 pricing comparisons citing vendor pages
(stacksfree.com 1 Dec 2026; gregale.dev 2–4 Dec 2026; devshot.co Nov 2026).
Re-verify on provider pricing page at deploy time.

## Recommendation: Render Free (Singapore region)
- Already connected via custom connector (API key in Secure Vault) — deploy can
  be done by Muse via API after approval, no new account/card.
- WebSocket messages keep it awake during play; 750 hrs/mo ≈ one service
  awake ~24/7 (720–744 hrs) — enough if it's the only free service kept warm.
- **Honest trade-off:** first player after 15+ idle minutes waits ~1 minute
  while it wakes (loading page). On CrazyGames that first-connect delay may
  hurt QA/retention. Mitigations: client "waking server…" message + retry;
  optional keep-warm ping (uses instance hours; check Render ToS at deploy).
- Paid upgrade path if game gains players: Render Starter $7/mo (no sleep)
  or Railway Hobby $5/mo — owner approval + payment method needed then.

## Code changes needed (small)
1. `client/js/network.js`: configurable server URL —
   `window.io(SERVER_URL, {...})` where SERVER_URL comes from a config
   constant / query param / build-time replacement; same-origin when hosted
   on Render itself, Render URL when packaged for CrazyGames.
2. Vendor `socket.io-client` dist + Three.js into CrazyGames package;
   relative paths (per CRAZYGAMES-READINESS.md blockers 1–3).
3. Client UX: connecting/waking state with honest "server waking, ~1 min"
   message and automatic retry (reconnectionAttempts already 8; raise
   timeout for cold start).
4. Optional: `render.yaml` blueprint (web service, build `npm install`,
   start `npm start`, healthCheckPath `/health`, region singapore, plan free).
5. Profiles: accept ephemeral JSON for launch; note in-game that stats may
   reset until DB added.

## Deploy steps (after owner approves Render)
1. Create Render web service via connector API (repo or direct deploy per
   connector capability; if GitHub repo needed, owner approves repo push —
   git identity still unset, do not invent).
2. Set region Singapore, plan Free, start command, health check `/health`.
3. Verify: `GET /health` 200, page loads, Socket.IO handshake over wss.
4. Update client config with live server URL; rebuild CrazyGames package.
5. Record in hosting registry; report live URL.

## Test plan
- Two browser clients (desktop + phone): create room, join with code, ready,
  start, move/tag, game over, leaderboard; disconnect/rejoin mid-round.
- Cold-start test: wait 20 min idle, measure first connect time.
- Latency check from Nepal (ping/round-trip in game), 10-player room load.
- Existing test suite still 28/28 after network.js change.

## CrazyGames implications
- Server must be live and responsive during their QA; sleep/wake delay is the
  main risk — consider submitting when server is warm, and Full Launch later
  needs CrazyGames SDK (gameplayStart/Stop, invite links) per readiness doc.
- Multiplayer games needing large audience may skip Basic Launch.

## Decision needed from owner
Approve Render Free deploy (Singapore) — or choose Railway Hobby $5/mo /
Fly.io (card) for no-sleep. No deploy/purchase until he says so.
