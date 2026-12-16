# Operation Blackout — Event Content Guide

All questions, answers, clues, timers, scoring, and wildcard cards live in this folder. **You do not need to edit any source code to change event content.**

## Files
1. `questions.json` — Story intro, phases 1–4, phase 5 investigation link, hints, clues, wildcard, and master code format.
2. `investigations/think_before_you_trust.json` — Phase 5 AI Forensics investigation (AI report, 8 evidence files, timeline, answer key, rubric, thresholds, and clue).
3. `config.json` — Event name, scoring values, cooldowns, phase buffer, final placement bonuses, and wildcard card weights.

## Editing Phase 5 Investigation (`investigations/think_before_you_trust.json`)
- Edit `aiReport` (title, classification, confidencePercent, 5 claims), `evidence` (add/remove/edit files), `rootCauseOptions`, `timelineEvents`, `promptInjectionOptions`, and `correctiveActions`.
- Edit `answerKey` (server-only — never sent to players) and `rubric` (points per section), `completionThreshold` (default 80), `maxSubmissions` (default 2), `maxAnalysisQueries` (default 3), `timeLimitSec` (default 600), and `clue`.
- Run `npm run content:check` or click **Reload Content** in the localhost Admin Console (`http://127.0.0.1:3001`). Failed reloads leave active valid content untouched.

## Editing `questions.json`
- **`schemaVersion`**: Must be `1`.
- **`phases`**: Any number of phases (`id` must be unique positive integers, e.g. `1, 2, 3...`).
  - `timeLimitSec`: Positive integer (seconds).
  - `clue`: `{ "label": "...", "value": "fallback" }` or add `"values": { "A": "...", "B": "..." }` (the **clueByVariant** option) when variant A and variant B produce different clue values.
  - `questions`: Any number of questions per phase (`id` must be unique across the whole file).
    - `type`: `"text"`, `"number"`, or `"choice"`.
    - `variants`: Must include `"A"` and `"B"`.
      - For `text`: `prompt`, `answer`, optional `alternatives: string[]`.
      - For `number`: `prompt`, `answer` (numeric string or number), optional `alternatives`.
      - For `choice`: `prompt`, `options: [{ "id": "opt1", "label": "..." }]`, `answer` (must match an option `id`).
    - `hints`: Array of non-empty hint strings (optional, can be `[]`).
- **`wildcard`**:
  - `unlocksAfterPhase`: Must match an existing phase `id` (or `0` to unlock immediately).
  - `timeLimitSec`: Positive integer.
  - `type`: Optional (`"text"`, `"number"`, or `"choice"`, defaults to `"text"`).
  - `variants`: `"A"` and `"B"`.
- **`masterCode`**:
  - `format`: Template using `{p<phaseId>}` placeholders (e.g. `"{p1}-{p2}-{p3}-{p4}-{p5}"`). Every `{p<id>}` must reference an existing phase ID.

## Editing `config.json`
- **`schemaVersion`**: Must be `1`.
- **`scoring`**: Integer values (`correct > 0`, `hintPenalty >= 0`, `wrong <= 0`, `wildcardWrong <= 0`, `maxLossFromSabotageAndSteal >= 0`).
- **`cards`**: `effect` must be one of `gain`, `target_lose`, `steal_from_above`, `block_next_penalty`, `add_time_sec`, `lose`; `weight > 0`; `value > 0`.

## Validating Changes
Run:
```bash
npm run content:check
```
This checks all rules without printing secret answers. In production, use the **"Reload Content"** button in `/admin` after editing these files; if the new files have an error, the server keeps the previous valid content running.
