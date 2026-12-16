# Operation Blackout — Supplemental Antigravity Prompt
## Gap-Filling, Hardening, and Completion Requirements

> **How to use:** Attach your original **Operation Blackout** prompt and this file together in Antigravity. Treat the original prompt as the primary product specification. This supplemental prompt adds precision to ambiguous rules, closes security and reliability gaps, and defines additional implementation and acceptance requirements.
>
> **Do not replace, weaken, or silently reinterpret the original prompt.** Preserve its visual direction, features, stack, game rules, and deliverables. If a requirement here appears to conflict with the original, identify the conflict and explain the proposed resolution before changing behaviour.

---

## 1. Your task

Act as the senior technical lead responsible for turning the original Operation Blackout specification into a reliable, event-ready application.

First inspect the existing repository and the attached original prompt. Then:

1. Produce a concise implementation plan and identify any unresolved decisions.
2. Map every requirement in both prompts to an implementation area.
3. Implement the missing details below without duplicating or breaking existing functionality.
4. Add automated tests and run the application locally.
5. Verify the actual team, admin, and projector flows in a browser.
6. Fix issues found during testing; do not merely report them.
7. Finish with a clear implementation report, test results, known limitations, and event-day operating instructions.

Do not stop after creating mock screens, static UI, or a non-functional prototype. All controls must perform their stated actions and all game state must be backed by the server and persisted.

## 2. Resolve game-rule ambiguities explicitly

Document these rules in a `GAME_RULES.md` file and implement them consistently on the server. Do not leave important behaviour to accidental implementation details.

### 2.1 Team and phase progression

- Each team progresses independently unless the event administrator explicitly chooses a global phase start or global pause.
- A team may only answer questions in its currently active phase.
- A locked phase cannot be accessed by changing a URL, editing client state, or calling an API directly.
- Completing a phase awards its clue once and unlocks the next phase according to the configured progression rules.
- Repeated requests, refreshes, reconnects, or multiple devices must never award the same completion reward twice.
- Define and display the difference between:
  - event not started;
  - team joined but waiting;
  - phase active;
  - phase completed;
  - phase expired;
  - event paused;
  - event finished.
- Admin actions that affect one team must not accidentally affect every team. Global actions must be clearly labelled and confirmed.

### 2.2 Server-authoritative timers

- Store timer state on the server as a start/end timestamp or an equivalent persisted representation. Do not rely on a browser countdown as the source of truth.
- The client may display a locally ticking countdown, but it must periodically reconcile with server time.
- On refresh or reconnect, return the authoritative remaining time and current phase state.
- On server restart, restore the correct remaining time and paused/running state from SQLite.
- When a timer expires, atomically lock that phase for that team and reject late answers, hints, and wildcard actions.
- Define pause/resume semantics precisely: pausing records the remaining duration; resuming continues from that duration rather than restarting the timer.
- Prevent duplicate timer-expiry processing when multiple server events or requests occur at nearly the same time.
- Define whether the configured phase buffer is added between phases, and ensure it is applied once only. Show the buffer clearly to teams and admins if it is part of the player experience.

### 2.3 Wildcard and card-effect edge cases

Implement each card effect as a server-side transaction with a single, auditable result.

- **Bonus:** Add the configured points once.
- **Sabotage:** Select a valid opposing team using a documented eligibility rule. Do not allow a team to target itself. If no eligible target exists, use a documented fallback (recommended: convert the draw to a harmless outcome or redraw from eligible cards; choose one policy and show it in `GAME_RULES.md`).
- **Steal:** Determine the eligible team ranked immediately above the acting team at the instant the effect is applied. Document tie-breaking. If there is no team above, use a documented fallback and do not create points from nothing.
- **Shield:** Consume one shield only when it actually blocks an eligible penalty. Clarify whether it blocks sabotage, steal, ordinary penalties, or all of these; implement the same rule everywhere.
- **Time Freeze:** Specify exactly which timer it extends. Recommended default: add the configured seconds to the acting team's currently active phase timer, only if that phase is still active. It must not extend an expired phase or the global event duration unless the admin explicitly configures that behaviour.
- **Backfire:** Apply the configured loss once, respecting any applicable shield rule.
- Apply the original prompt's maximum cumulative loss cap from sabotage and steal per team. Track the amount already lost through those two effects separately from ordinary wrong-answer penalties and backfire.
- Use a database transaction so the effect, score changes, shield consumption, event log, and recent-activity item either all succeed together or all roll back.
- Store enough metadata to explain every effect later: acting team, affected team, card, configured value, actual value applied, blocked/reduced status, timestamp, and reason.
- Prevent duplicate card draws if the client retries after a timeout or reconnects.

### 2.4 Scoring and ranking

- Keep all scoring values in `config.json`; do not duplicate numeric game rules in frontend components or scattered backend files.
- Use integer points unless the original content/config explicitly requires another representation.
- Define score tie-breaking deterministically. Recommended order:
  1. higher score;
  2. more phases completed;
  3. earlier timestamp at which the current score was reached;
  4. stable team ID as the final deterministic fallback.
- Confirm whether final bonuses affect the final ranking. Recommended: apply the bonus to the final score before calculating final positions, and record the bonus as its own audit event.
- Enforce the first-, second-, and third-place master-code bonuses atomically. Two teams submitting at nearly the same time must not both receive the same place bonus.
- A team that has already submitted a correct master code must not receive another placement or bonus by resubmitting.
- Record the exact score before and after every score-changing event.

## 3. Master-code and clue security

The original prompt requires teams to collect clues while keeping answers and the complete master code secret. Enforce this distinction carefully.

- The browser may receive only clues that the team has legitimately earned.
- Never send future phase clues, unearned clues, all clue values, `clue.values` maps for every variant, the master-code format if it reveals secret values, or the assembled master code to the browser.
- Build the expected master code on the server from the team's assigned variants and earned phase data.
- Validate master-code submissions only on the server.
- Do not include the expected master code in API errors, logs returned to clients, HTML, JavaScript bundles, source maps, WebSocket messages, or admin responses exposed to team sessions.
- Admin access may display sensitive answers only if explicitly required for event operations; protect those routes separately and never broadcast those values.
- Return safe, minimal DTOs (data-transfer objects) to clients. Do not serialize database rows or internal content objects directly.
- Add automated tests that inspect API and WebSocket payloads to confirm that answers, unearned clues, and the expected master code are absent.

## 4. Authentication, authorization, and abuse prevention

### 4.1 Team access

- Generate an unpredictable team session token after a successful join.
- Store only a secure hash of long-lived tokens where practical; never expose admin credentials or secrets to the browser.
- Validate team membership and authorization on every protected request and socket event.
- Support two or more devices for the same team without creating duplicate teams or duplicating rewards.
- Provide a safe way for a team to reconnect after refreshing or losing connectivity.
- Do not let a team change its ID, assigned version, score, phase, timer, or role through client-supplied fields.

### 4.2 Admin access

- Read the admin password from environment configuration; fail safely if it is missing in production.
- Hash passwords using a suitable password-hashing algorithm. Do not store the plaintext admin password in SQLite or source control.
- Use secure, HTTP-only, same-site cookies for browser sessions where feasible; protect state-changing requests against CSRF.
- Add login rate limiting, session expiration, logout, and server-side session invalidation.
- Require confirmation for destructive or broad-impact operations such as resetting a team, resetting the event, or freezing the board.
- Require a reason for manual score changes and store the authenticated admin identity, reason, old value, new value, and timestamp.
- Never expose admin routes or admin socket events to team sessions.

### 4.3 Input validation and rate limits

- Validate all request bodies, query parameters, path parameters, and socket payloads on the server.
- Enforce sensible length limits for team names, event codes, answers, and free-text fields.
- Sanitize output to prevent stored and reflected cross-site scripting. Prefer safe text rendering; do not render player-provided HTML.
- Rate-limit join attempts, answer attempts, hint requests, master-code attempts, and admin login attempts.
- Apply a short, configurable wrong-answer cooldown per team and question. The server must enforce it even if the UI is bypassed.
- Return generic error messages that do not reveal the correct answer or internal validation details.
- Avoid logging raw session tokens, passwords, or unnecessary personal data.

## 5. Database integrity, persistence, and recovery

Design the SQLite schema with explicit relationships, indexes, constraints, and migrations. At minimum, persist:

- event configuration/version and event status;
- teams, team credentials/session references, and assigned A/B version;
- team phase state and authoritative timer state;
- question attempts and whether each question has been solved;
- hint usage and penalties;
- earned clues;
- wildcard draws and card-effect outcomes;
- shields and sabotage/steal loss totals;
- master-code submissions and placement awards;
- score ledger/audit events;
- admin actions and reasons;
- recent activity needed by the projector board.

Requirements:

- Use transactions for every operation that changes multiple related records.
- Add unique constraints or idempotency keys for one-time actions (question completion, clue award, wildcard draw, master-code placement).
- Add a migration strategy and keep schema changes versioned.
- Enable appropriate SQLite durability settings (including foreign keys and a considered journal mode) and document the choice.
- Handle database busy/locked errors with bounded retry or a clear failure response; do not silently drop writes.
- Create a backup/export procedure before the event and before destructive admin operations.
- Provide a recovery procedure for restoring the database and verifying the restored event state.
- Do not reset or overwrite an existing event database automatically on normal server startup.

## 6. Real-time protocol and reconnect behaviour

Define and document the Socket.IO event contract in a `REALTIME_EVENTS.md` file.

- Authenticate sockets during connection and authorize every event by role and team.
- Use rooms for team-specific updates, admin updates, and public leaderboard updates.
- Broadcast only the minimum information required by each audience.
- Never broadcast answers, expected master codes, private team tokens, admin credentials, or another team's private question state.
- Include event IDs, timestamps, and monotonically increasing revisions or sequence numbers so clients can ignore stale updates.
- Make client event handlers safe against duplicate delivery.
- On reconnect, fetch a complete authorized snapshot from the server before relying on incremental events.
- Reconcile score, rank, phase, timer, clues, wildcard state, and event status after reconnect.
- Define behaviour for temporary Wi-Fi loss, server restart, duplicate tabs, and a device switching networks.
- If a socket disconnects, the game must continue on the server; a disconnected client must not pause or reset the event.

## 7. Content schema and validation improvements

Keep the original requirement that content is editable outside the source code. Extend validation to cover:

- duplicate phase IDs and duplicate question IDs;
- missing or duplicate variant keys;
- missing required fields for each answer type;
- invalid answer values and malformed alternatives;
- empty prompts or hints;
- invalid clue labels or missing clue values;
- invalid or non-positive time limits;
- invalid wildcard unlock phase references;
- invalid card effect names, weights, or values;
- invalid master-code format placeholders;
- references to phases or questions that do not exist;
- unsupported content schema versions.

For `text` answers:
- trim leading/trailing whitespace and compare case-insensitively;
- normalize Unicode consistently;
- apply only explicitly configured normalization; do not remove meaningful punctuation by default;
- compare against the primary answer and accepted alternatives.

For `number` answers:
- parse strictly and reject trailing junk (for example, `443abc`);
- define whether decimal values, signs, and leading zeros are allowed;
- compare using a documented numeric rule and precision.

For `choice` answers:
- use stable option IDs rather than trusting display labels;
- validate that the submitted option ID belongs to that question and variant.

For A/B variants:
- assign the variant once at team creation or through an authenticated admin action;
- persist the assignment;
- never randomly reassign a team on refresh or reconnect;
- ensure the server uses the team's assigned variant for prompts, answers, hints, and clue values;
- ensure admin reassignment is audited and does not silently invalidate already-earned progress. Define whether reassignment is blocked after a team starts; recommended default: block it after the first question attempt unless an explicit reset is performed.

The `content:check` command should exit with a non-zero status on validation failure and print useful file/phase/question paths. It must not print secret answers in routine summaries.

## 8. Admin workflow safeguards

Make admin operations clear, auditable, and difficult to trigger accidentally.

- Separate global event controls from per-team controls visually and in the API.
- Show the current event status and each team's phase/timer state.
- Require a confirmation step for reset, version reassignment, and kill-switch operations.
- Explain the effect of a reset before confirming it, including whether scores, clues, attempts, shields, and audit history are retained.
- Prefer soft reset or a new event instance over destructive deletion of historical records.
- Make CSV export safe against spreadsheet formula injection (for example, cells beginning with `=`, `+`, `-`, or `@`).
- Include timestamps in a consistent timezone, and label the timezone in the admin interface and exported data.
- Add pagination/search/filtering for large team lists.
- Make the audit log searchable by team, action type, admin, and date.
- Show a visible status when content reload succeeds or fails; failed reloads must leave the currently active valid content untouched.
- The kill switch must have a precise definition: which player actions stop, whether timers stop, whether the board remains visible, and how an admin resumes. Document and test this behaviour.

## 9. Projector leaderboard details

- Create a public, read-only leaderboard data model separate from private team state.
- Never show answer text, clues, session information, or private team data on `/board`.
- Make the display legible at 1080p and 4K, with no accidental page scrolling.
- Auto-paginate when the number of teams exceeds the visible capacity; use a configurable page duration and avoid splitting a team row across pages.
- Pause auto-pagination when the board is in a final-results mode or when the admin has frozen the board, according to the documented rules.
- Provide clear visual states for event waiting, live, paused, final results, and connection lost.
- Show the time of the last successful server update and a reconnecting indicator if live updates stop.
- Ensure rank changes are understandable without relying on colour alone.
- Respect reduced-motion preferences and provide a low-motion projector mode.

## 10. Accessibility, responsive behaviour, and performance

In addition to the original visual direction:

- Use semantic headings, landmarks, labels, buttons, and form controls.
- Ensure all interactions work with keyboard only and have visible focus indicators.
- Announce important dynamic feedback (answer result, timer warning, phase cleared, connection loss) using appropriate ARIA live regions without flooding screen readers.
- Do not rely only on colour, animation, sound, or position to communicate game state.
- Provide a mute control that persists for the current device/session and does not affect other players.
- Respect `prefers-reduced-motion` and provide a setting to reduce visual effects.
- Avoid unnecessary canvas redraws; pause background animation when the tab is hidden and when reduced motion is enabled.
- Test the smallest supported viewport and ensure answer controls remain usable with the on-screen keyboard open.
- Lazy-load nonessential assets and avoid loading large libraries on every route if route-level splitting is practical.
- Measure and report initial bundle size and identify unusually large dependencies.
- Avoid animation loops or socket listeners being registered repeatedly after component re-renders.

## 11. Automated tests and event simulation

Add unit, integration, and end-to-end tests. Use deterministic fixtures and a controllable clock where possible.

### Required unit tests

- answer validation for text, number, choice, alternatives, whitespace, case, malformed input, and invalid variants;
- score changes for correct answers, wrong answers, hints, wildcard wrong answers, and manual admin adjustments;
- one-time question completion and clue awarding;
- timer start, pause, resume, expiry, and restart recovery;
- wildcard weighted draw distribution at the algorithm level (without relying on flaky statistical thresholds in ordinary CI);
- shield consumption and blocked penalties;
- sabotage/steal loss cap across multiple events;
- steal target selection and tie-breaking;
- master-code construction from team-specific variants;
- atomic first/second/third final bonuses under concurrent submissions;
- content reload success and failure behaviour.

### Required integration and security tests

- team A cannot read or mutate team B's private state;
- unauthenticated users cannot access admin endpoints;
- team sessions cannot invoke admin socket events;
- API and socket payloads do not expose answers, unearned clues, or the expected master code;
- repeated requests do not duplicate points, card effects, clue awards, or bonuses;
- expired timers reject late submissions;
- invalid content never replaces the currently active valid content;
- CSV export neutralizes spreadsheet formulas.

### Concurrent event test

Simulate at least 30 teams, with two clients/devices connected per team (at least 60 clients). Exercise joining, phase updates, answer submissions, leaderboard updates, reconnects, and wildcard effects.

Report:
- number of simulated teams and clients;
- test duration;
- errors and disconnects;
- server CPU and memory observations if measurable;
- update latency observations;
- any bottlenecks or limitations.

Do not claim a load test passed unless it was actually executed.

## 12. Browser verification and visual quality review

Use the actual running application, not just static code inspection.

Verify at minimum:

- team join and reconnect on a phone-sized viewport;
- complete phase flow, including wrong answer, hint, correct answer, and clue reveal;
- wildcard draw and each card effect, including edge cases;
- master-code submission and final ranking;
- admin login, pause/resume, per-team controls, content reload, reset confirmation, audit log, and CSV export;
- projector leaderboard updates, pagination, paused state, final-results state, and connection-loss state;
- two devices operating on the same team;
- refresh during an active timer;
- server restart and state recovery.

Capture screenshots at:
- 360–390px phone width;
- a typical laptop viewport;
- 1920×1080 projector size;
- 3840×2160 where practical.

Critique the results against the original design quality bar. Fix alignment, spacing, typography, contrast, overflow, focus, animation, and responsive issues before completion. Do not claim a viewport was verified unless it was actually tested.

## 13. Operational readiness and documentation

Add or update the following documents:

### `GAME_RULES.md`
A plain-language explanation of progression, timers, scoring, card effects, tie-breaking, master-code bonuses, pause behaviour, and edge cases.

### `REALTIME_EVENTS.md`
Socket event names, payload shapes, audience/room permissions, authentication rules, reconnect snapshot behaviour, and revision handling. Use safe example payloads only.

### `SECURITY.md`
Threat model, trust boundaries, session handling, rate limits, secret management, data exposure rules, backup practices, and known limitations.

### `EVENT_DAY_CHECKLIST.md`
A practical checklist covering:
- laptop and power setup;
- local Wi-Fi/router setup;
- server startup and health check;
- admin login;
- projector connection and browser full-screen mode;
- QR code/local URL distribution;
- test team and test round;
- database backup;
- sound and mute check;
- network interruption procedure;
- server restart/recovery procedure;
- final results and CSV export;
- post-event backup and shutdown.

### README updates
Include:
- exact setup commands;
- environment variables and `.env.example`;
- development and production commands;
- local Wi-Fi hosting instructions;
- how to find the host laptop's LAN IP safely;
- how to generate and display a QR code for the local team URL;
- firewall/network troubleshooting;
- database location and backup/restore steps;
- how to run tests and `content:check`;
- known constraints for offline use.

For offline operation, verify that the app does not require external network calls at runtime. Bundle or self-host fonts, icons, scripts, and sounds required during the event. Explain any feature that still requires internet access.

## 14. Configuration and deployment checks

- Validate required environment variables at startup and show actionable errors without printing secret values.
- Provide separate development and production configurations.
- Bind to an appropriate LAN interface for event use, while documenting the security implications and firewall requirements.
- Do not expose the admin panel to the public internet by default.
- Add a health endpoint that reports service/database readiness without disclosing secrets or private event data.
- Add graceful shutdown so active database writes finish safely.
- Ensure production builds do not include test credentials, dummy secrets, debug routes, or secret content.
- Confirm that the app can run on one ordinary event laptop and that the documented commands match the actual package scripts.

## 15. Definition of done

The work is complete only when all applicable items below are true:

- [ ] Original prompt requirements are preserved and implemented.
- [ ] This supplemental prompt's game-rule ambiguities are documented and resolved.
- [ ] Answers and expected master codes remain server-only.
- [ ] Team and admin authorization is enforced on HTTP and WebSocket paths.
- [ ] State survives refreshes, reconnects, and a controlled server restart.
- [ ] Scoring, card effects, caps, and final bonuses are transaction-safe and idempotent.
- [ ] Content validation catches malformed and inconsistent data.
- [ ] Content reload failure does not corrupt active content.
- [ ] Automated unit and integration tests pass.
- [ ] The 30-team / 60-client simulation has been run, or any inability to run it is clearly disclosed.
- [ ] Team, admin, and projector flows have been browser-tested at the required sizes.
- [ ] Accessibility and reduced-motion behaviour have been checked.
- [ ] Offline runtime requirements have been verified.
- [ ] Documentation and event-day checklist are complete.
- [ ] No placeholder buttons, fake data flows, or unimplemented advertised features remain.
- [ ] Known limitations and trade-offs are stated honestly.

## 16. Final report format

At the end, provide a concise report containing:

1. **Implemented:** major features completed.
2. **Rules resolved:** decisions made for ambiguous game mechanics.
3. **Security:** protections implemented and tests performed.
4. **Testing:** exact test commands, pass/fail counts, browser viewports tested, and load-test results.
5. **Operations:** how to start the event, access admin, open the board, and share the team URL.
6. **Files created/changed:** important project files and documentation.
7. **Known limitations:** anything incomplete, untested, or dependent on external services.
8. **Trade-offs:** any deviation from the original stack or specification, with reasons.

Be truthful about what was actually built and tested. Do not mark a requirement complete based only on having written code for it.
