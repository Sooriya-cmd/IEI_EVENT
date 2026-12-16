# Operation Blackout — Official Game Rules

## 1. Progression & Variants
- Teams join with a unique **Team Callsign** and **Event Access Code**.
- Each team is silently assigned variant **A** or **B** at creation (persisted in SQLite; never re-randomized on refresh).
- A 6-character **Team Link Code** is shown in the Mission Hub so a teammate on a second device can join the same team without creating duplicates.
- Teams progress independently through layers unless an admin explicitly force-starts a layer globally. Only the currently `active` layer accepts answers or hints.
- Completing all questions in a layer awards its **clue** once, unlocks the next layer, and unlocks the **Wildcard** after the configured layer (`unlocksAfterPhase`).

## 2. Server-Authoritative Timers & Pause Behaviour
- Layer and wildcard timers are stored on the server as `ends_at` (epoch ms). Client countdowns are display-only and reconcile with `serverTime`.
- When a layer timer expires, the server atomically marks that layer `expired` and advances the team to the next layer. Late submissions are rejected.
- **Pause / Resume**: Pausing records `remaining_ms = ends_at - now` for every active layer/wildcard. Resuming sets `ends_at = now + remaining_ms`.
- **Phase Buffer**: `phaseBufferSec` in `config.json` is reserved for organizer-paced transitions; in independent progression, the next layer starts immediately upon completion or expiry.

## 3. Scoring, Cooldowns & Tie-Breaking
All numeric values come from `content/config.json`:
- **Correct answer**: `+5` pts (once per question).
- **Hint**: `-2` pts (confirmed before revealing).
- **Wrong answer**: `-1` pt, followed by a `5s` server-enforced cooldown per team and question.
- **Wrong wildcard**: `-5` pts (locks wildcard as `failed`).
- **Deterministic Tie-Breaking**:
  1. Higher `score`
  2. More `phasesCompleted`
  3. Earlier `score_reached_at` timestamp
  4. Stable team `id` (ascending)

## 4. Wildcard Card Effects & Caps
Drawn using weighted random selection inside a database transaction:
- **Bonus**: `+10` pts to acting team.
- **Sabotage**: Acting team selects an opposing team (`-5` pts). If no other active team exists, the effect fizzles harmlessly.
- **Steal**: Takes `5` pts from the team ranked immediately above at the instant of draw. If acting team is `#1`, it fizzles harmlessly (no points created from nothing).
- **Shield**: Grants `1` Shield. Consumed automatically to block the next **Sabotage**, **Steal**, or **Backfire** (does not block self-inflicted wrong answers or hints).
- **Time Freeze**: Adds `+180s` to the acting team's currently active layer timer.
- **Backfire**: Acting team loses `3` pts (blocked if Shield is active).
- **Sabotage & Steal Loss Cap**: A team can lose at most `10` cumulative points total from Sabotage and Steal combined (`maxLossFromSabotageAndSteal`).

## 5. Master Code & Final Bonuses
- Expected master code is assembled on the server from each layer's clue value for the team's assigned variant (`A` or `B`).
- First three teams to submit the exact master code receive `+10`, `+7`, and `+5` pts atomically.
- Bonuses are included in the final score before final ranking.

## 6. Kill Switch
- Engaging the **Kill Switch** (`board_frozen = true`) immediately blocks all team answer, hint, wildcard, and master-code submissions while keeping the projector board visible in a `BOARD FROZEN` state.
