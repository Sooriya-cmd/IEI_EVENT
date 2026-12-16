# Operation Blackout — Realtime Socket.IO Protocol

## 1. Connection & Authentication (`io.use`)
Clients pass `auth: { role, token }` during handshake:
- `role: "board"` — Public read-only projector. Joins room `board`.
- `role: "team"` — Requires valid `token` verified against `team_sessions`. Joins `board` and `team:<teamId>`. Invalid tokens are rejected with `UNAUTHORIZED_TEAM`.
- `role: "admin"` — Requires valid `admin_token` HTTP-only cookie or token verified against `admin_sessions`. Joins `board` and `admin`. Invalid tokens are rejected with `UNAUTHORIZED_ADMIN`.

## 2. Events & Payloads (Server → Client)
Every snapshot includes a monotonically increasing `revision` and `serverTime`. Clients ignore any incoming payload with `snap.revision < current.revision`.

- **`team:update`** (room `team:<teamId>`): `SafeTeamSnapshot` — team score, rank, phase statuses, unlocked questions (no answers!), revealed hints, earned clues only, wildcard status, and master code unlock state.
- **`board:update`** (room `board`): `SafeBoardSnapshot` — public standings (`rank`, `name`, `score`, `phasesCompleted`, `shields`, `placement`) and `recentEvents` feed. Never includes answers, clues, or tokens.
- **`admin:update`** (room `admin`): `{ revision, serverTime }` — triggers admin console refresh.

## 3. Reconnect & Resilience
- On `connect`, the server emits the latest authorized snapshot, and the client also fetches `/api/team/snapshot` or `/api/board` to guarantee full state reconciliation after Wi-Fi drops or server restarts.
- Disconnecting a client never pauses or resets the game on the server.
- Client-emitted `admin:command` events from non-admin sockets are rejected with `error:auth`.
