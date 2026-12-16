# Operation Blackout — Security Architecture

- **Server-Only Secrets**: Answers, `clue.values` for unearned/other phases, and the assembled master code never leave the server. DTOs in `server/dto/snapshots.ts` strip all sensitive fields.
- **Authentication & Sessions**:
  - Team sessions use 256-bit random tokens hashed with SHA-256 (`team_sessions`).
  - Admin sessions use `ADMIN_PASSWORD` from `.env` (checked via timing-safe SHA-256 comparison), stored as HTTP-only `SameSite=Lax` cookies backed by `admin_sessions` in SQLite.
  - State-changing admin routes require the `X-Requested-With: OperationBlackout` CSRF header.
- **Input Validation & XSS**: All HTTP payloads are validated with `zod`. Player text is rendered via React text nodes (`PromptRenderer`), never `dangerouslySetInnerHTML`.
- **Rate Limiting & Cooldowns**: In-memory rate limiters protect `/api/team/join`, answer/hint/master-code endpoints, and `/api/admin/login`. Wrong answers enforce a per-team/question cooldown in SQLite.
- **CSV Formula Injection**: `escapeCsvCell()` prefixes cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`.
- **Production Guardrails**: Server refuses to start in `NODE_ENV=production` if `EVENT_CODE`, `ADMIN_PASSWORD`, or `SESSION_SECRET` are missing or left at defaults.
- **Known Limitations**: Designed for single-host LAN events; rate limiters are in-memory (single-process). Do not expose `/admin` to the public internet without TLS and a reverse proxy.
