# Operation Blackout

Live college tech event game web app — cyber-noir incident-response console with mobile-first team play, real-time projector leaderboard (`/board`), and password-protected admin console (`/admin`). **100% offline-ready** on a single laptop over local Wi-Fi.

## Quick Setup

```bash
npm install
cp .env.example .env   # edit EVENT_CODE, ADMIN_PASSWORD, SESSION_SECRET
npm run content:check  # validate /content/questions.json & /content/config.json
```

## Development & Production Commands

- **Development** (hot-reload server + Vite client + content watch):
  ```bash
  npm run dev
  ```
- **Production Build & Start** (single-port server on `PORT`, default `3000`):
  ```bash
  npm run build
  npm start
  ```
- **Seed 6 Demo Teams** (for leaderboard testing):
  ```bash
  npm run seed
  ```
- **Run Automated Tests** (unit, security integration, and 30-team/60-client load test):
  ```bash
  npm test
  ```

## Hosting on Local Wi-Fi (Zero Internet Required)

All fonts (`@fontsource`), icons (`lucide-react`), scripts, and sound effects (`/sounds/*.wav`) are bundled/self-hosted locally.
1. Connect the host laptop and participant devices to the same Wi-Fi/router.
2. Find your laptop's LAN IP:
   - **Windows**: `ipconfig` (look for `IPv4 Address`, e.g. `192.168.1.42`) — the server also prints all LAN URLs on startup.
   - **macOS/Linux**: `ip addr` or `ifconfig`.
3. Allow TCP port `3000` (or your `PORT`) through the host firewall for Private/Local networks.
4. Open `/admin`, click **Team QR**, and show the QR code for `http://<LAN_IP>:3000/`.
5. Open `/board` on the projector in full-screen (`F11`).

## Database Backup & Recovery

- SQLite database lives at `DATABASE_PATH` (default `./data/blackout.db`) in `WAL` mode with `foreign_keys = ON`.
- **Backup**: Stop the server (or use SQLite `.backup`) and copy `./data/blackout.db`.
- **Restore**: Replace `./data/blackout.db` with your backup and run `npm start`. Existing event databases are never overwritten on startup.

## Documentation
- [DESIGN.md](DESIGN.md) — Design tokens, typography, and component rules
- [GAME_RULES.md](GAME_RULES.md) — Progression, timers, scoring, card effects, and tie-breaking
- [REALTIME_EVENTS.md](REALTIME_EVENTS.md) — Socket.IO rooms, auth, and revision sync
- [SECURITY.md](SECURITY.md) — Threat model, rate limits, and secret handling
- [EVENT_DAY_CHECKLIST.md](EVENT_DAY_CHECKLIST.md) — Step-by-step live event runbook
- [content/README.md](content/README.md) — How to edit questions, clues, and scoring without code
