# Operation Blackout — Operator & Customization Guide

This guide covers how to run **Operation Blackout** in Development and Production modes, find your LAN IP, configure `.env` secrets, customize questions/investigations, and troubleshoot common issues.

---

## 1. Interface URLs (At a Glance)

| Interface | Development Mode (`npm run dev:all`) | Production Mode (`npm start`) |
|---|---|---|
| **Player App (Local)** | `http://localhost:5173/` | `http://localhost:3000/` |
| **Player App (LAN / Phones)** | `http://<LAN_IP>:5173/` | `http://<LAN_IP>:3000/` |
| **Projector Leaderboard** | `http://localhost:5173/board` | `http://localhost:3000/board` |
| **Leaderboard (LAN)** | `http://<LAN_IP>:5173/board` | `http://<LAN_IP>:3000/board` |
| **Admin Console (Localhost Only)** | `http://127.0.0.1:4174/` | `http://127.0.0.1:3001/` |

> **Security Note:** The Admin Console is bound strictly to `127.0.0.1` and cannot be opened from another device or via the LAN IP.

---

## 2. Development Mode Setup

Use Development Mode when editing code or testing live hot-reload.

1. **Start all three processes (Backend + Player/Board Vite + Admin Vite):**
   ```powershell
   npm run dev:all
   ```
2. **Or start Player and Admin separately in two terminals:**
   - Terminal 1 (Backend `:3000` + Player/Board `:5173`):
     ```powershell
     npm run dev:player
     ```
   - Terminal 2 (Admin `:4174` on `127.0.0.1`):
     ```powershell
     npm run dev:admin
     ```
3. **Stop Development Servers:** Press `Ctrl+C` in the terminal.

---

## 3. Production Mode Setup (Event Day)

In Production Mode, the Node server serves the built Player/Board bundle (`dist/`) on `0.0.0.0:3000` and the built Admin bundle (`dist-admin/`) on `127.0.0.1:3001`.

1. **Build the client, admin, and server bundles:**
   ```powershell
   npm run build
   ```
2. **Start the production servers:**
   ```powershell
   npm start
   ```
3. **Stop the production servers:** Press `Ctrl+C` in the terminal (or close the Node process). Graceful shutdown closes SQLite WAL cleanly.

---

## 4. Finding Your Laptop's LAN IP

When `npm start` or `npm run dev:all` runs, the terminal automatically prints all detected IPv4 LAN URLs (for example `http://10.32.172.158:3000/`).

You can also check manually in PowerShell:
```powershell
ipconfig
```
Look for **IPv4 Address** under your active Wi-Fi adapter, and share `http://<IPv4_Address>:3000/` (Production) or `http://<IPv4_Address>:5173/` (Development) with participants.

---

## 5. Environment File (`.env`) & Password/Secret Management

All passwords and configuration live in `.env` at the project root (`e:\Projects\Main_projects\iei\.env`).  
*(Never commit `.env` to Git; `.env.example` is the safe template.)*

```env
PORT=3000
ADMIN_PORT=3001
HOST=0.0.0.0
NODE_ENV=production

EVENT_CODE=BLACKOUT2026
ADMIN_PASSWORD=<your-strong-admin-password>
SESSION_SECRET=<your-long-random-session-secret>

DATABASE_PATH=./data/blackout.db
WRONG_ANSWER_COOLDOWN_SEC=5
BOARD_PAGE_SIZE=10
BOARD_PAGE_DURATION_SEC=12
TIMEZONE=Asia/Kolkata
```

- **Changing Passwords/Secrets:** Edit `EVENT_CODE`, `ADMIN_PASSWORD`, or `SESSION_SECRET` in `.env` and restart the server (`Ctrl+C`, then `npm start`).
- **Tab-Switch Authorization Codes:** When a player is locked for leaving the game tab, open the Admin Console (`http://127.0.0.1:3001/`), click **`GEN CODE`** next to the locked player, and share the one-time 8-character code.

---

## 6. Modifying Content, Validating & Reloading

You do not need to modify source code to change questions, answers, clues, or scoring.

1. **Phases 1–4 Questions & Clues:** Edit [content/questions.json](file:///e:/Projects/Main_projects/iei/content/questions.json).
2. **Phase 5 AI Forensics Investigation:** Edit [content/investigations/think_before_you_trust.json](file:///e:/Projects/Main_projects/iei/content/investigations/think_before_you_trust.json) (`aiReport`, `evidence`, `answerKey`, `rubric`, `completionThreshold`, `maxSubmissions`, `maxAnalysisQueries`, `timeLimitSec`).
3. **Scoring & Wildcard Cards:** Edit [content/config.json](file:///e:/Projects/Main_projects/iei/content/config.json).
4. **Validate before applying:**
   ```powershell
   npm run content:check
   ```
5. **Reload Live Without Restarting:**
   - In **Development**, saving any JSON in `content/` hot-reloads automatically.
   - In **Production**, click **`Reload Content`** in the Admin Console (`http://127.0.0.1:3001/`). If the new JSON is invalid, the server rejects the reload and keeps the previous valid content active.

---

## 7. Common Errors & Troubleshooting

- **`EADDRINUSE: address already in use 0.0.0.0:3000` (or `3001`):**
  An earlier Node server is still running. Stop it in PowerShell before starting again:
  ```powershell
  Get-NetTCPConnection -LocalPort 3000,3001,5173,4174 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
  ```
- **Phones on Wi-Fi cannot open `http://<LAN_IP>:3000/`:**
  1. Ensure the host laptop and phones are on the same Wi-Fi (with AP/client isolation disabled on the router).
  2. Allow TCP port `3000` (or `5173` in dev) through Windows Defender Firewall on Private networks.
- **Admin Console shows `403 Admin access is restricted to localhost`:**
  You are accessing the Admin port using a LAN IP instead of `http://127.0.0.1:3001/` (or `http://127.0.0.1:4174/` in dev). Open it on the host laptop using `127.0.0.1`.
- **`Missing or insecure production environment variables` on `npm start`:**
  Set non-default values for `EVENT_CODE`, `ADMIN_PASSWORD`, and `SESSION_SECRET` in `.env`.
