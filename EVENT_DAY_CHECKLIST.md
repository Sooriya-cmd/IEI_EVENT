# Operation Blackout — Event-Day Checklist

- [ ] **Laptop & Power**: Host laptop plugged into AC power; sleep/hibernate disabled on lid close or idle.
- [ ] **Local Wi-Fi / Router**: Dedicated event router or hotspot active; client isolation **disabled** so phones can reach the host laptop's LAN IP.
- [ ] **Content Check**: Run `npm run content:check` and verify phases, timers, and clue chain pass.
- [ ] **Build & Start**: Set `.env` (`NODE_ENV=production`, strong `ADMIN_PASSWORD`, `SESSION_SECRET`, `EVENT_CODE`), run `npm run build` and `npm start`.
- [ ] **Health Check**: Open `http://localhost:3000/api/health` and confirm `{"ok":true,"status":"ready"}`.
- [ ] **Admin Login**: Open `http://localhost:3000/admin`, log in, and verify teams list is clean.
- [ ] **Projector Setup**: Open `http://<LAN_IP>:3000/board` on the projector browser in full-screen (`F11`).
- [ ] **QR Code / URL**: Click **Team QR** in `/admin` and display/share the local URL (`http://<LAN_IP>:3000/`) with participants.
- [ ] **Test Round & Sound Check**: Join a test team on a phone, test sound/mute, then **Reset** or clear the DB before the real start.
- [ ] **Pre-Event Backup**: Copy `./data/blackout.db` (and `-wal`/`-shm` if present) before starting.
- [ ] **Network Interruption**: If Wi-Fi blips, server timers keep running; clients auto-reconcile on reconnect.
- [ ] **Server Restart / Recovery**: Restart `npm start`; SQLite WAL restores all teams, timers, and scores automatically.
- [ ] **Final Results & Export**: Click **Finish Event** in `/admin`, show Final Results on `/board`, click **Export CSV**, and back up `./data/blackout.db`.
