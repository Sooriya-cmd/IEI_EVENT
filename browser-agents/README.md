# Operation Blackout — Automated Browser UI Stress-Test Suite

Isolated Playwright (`playwright-core` + local Google Chrome) browser automation suite for verifying all Player (`/`), Projector Board (`/board`), and Localhost-Only Admin (`127.0.0.1`) UI workflows, HTTP routes, Socket.IO real-time sync, and high-concurrency readiness (>40 teams / >74 concurrent browser pages) without modifying any application server, client, content, test, or database files.

## Files

- `serverLauncher.mjs` — Starts an isolated production server using `dist-server/app.js`, `dist/`, `dist-admin/`, and a temporary SQLite database in `os.tmpdir()` (protecting `./data/blackout.db`), or attaches to an existing server via `--player-url` / `--admin-url`.
- `playerAgent.mjs` — Real Chromium UI driver for Join (`/`), negative joins (`403`/`409`), session restore, Phases 1–4 (wrong answer cooldown, hints, answers), Wildcard (`open`/`answer`/`target` sabotage), Tab-Switch Violation & Unlock, Phase 5 Investigation (`open`/`analyze`/Parts A–E/`submit`), Master Code, Freeze rejection (`423`), and Disconnect.
- `boardAgent.mjs` — Real Chromium UI driver for `/board` (`SYNCED`, `Standings (N Teams)`, `board:update` Socket.IO telemetry, `LIVE`/`EVENT PAUSED`/`BOARD FROZEN`/`FINAL RESULTS`, low-motion toggle, secret-leakage verification).
- `adminAgent.mjs` — Real Chromium UI driver for Localhost-Only Admin (`login` + negative `401`, `Team QR`, broken `/board` link diagnostic, `Start`/`Pause`/`Resume`/`Finish`, `Kill Switch`, `L1` global phase start, `Reload Content`, Search for teams ranked >20, `Adjust Score`, `ADJUST TIME`, `Var`, `GEN CODE`, `Reset Inv`, `Audit Log`, `Export CSV`, `Logout`), plus authenticated probes for UI-unexposed endpoints and security checks (`CSRF`, `401`, Socket.IO auth).
- `runStressTest.mjs` — Orchestrates **41 teams / 75 concurrent real browser pages** across 3 headless Chrome instances, paces Wave 1 + Wave 2 around `joinLimiter` (`30 req / 60s` per IP), tests `429 RATE_LIMITED` burst protection, and writes `stress-report.json`.

## Usage

```bash
cd browser-agents
npm install
node runStressTest.mjs
```

Attach to an already-running live server:

```bash
node runStressTest.mjs --player-url http://127.0.0.1:3000 --admin-url http://127.0.0.1:3001 --event-code BLACKOUT2026 --admin-password aamai
```
