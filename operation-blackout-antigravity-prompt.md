# Antigravity Prompt: Operation Blackout (Live Event Game Web App)

> Paste everything below this line into Antigravity as the task prompt.

---

## 1. Role and goal

You are a senior product designer and full-stack engineer. Build **Operation Blackout**, a polished, production-quality web app for a live college tech event. Teams play on their own phones or laptops while volunteers run the event from an admin panel and a projector shows a live leaderboard.

This must **not** look or feel like a generic AI-generated app. Treat it like a shipped product with a real design system. Use whatever libraries, fonts, assets, tools and research you need to get the best result. Install packages, pull in open-licensed fonts, sounds and icons, and browse for references where useful. Plan first, then build, then test in the browser and refine the visuals before you finish.

## 2. Story and theme

*Technopolis is under cyber-attack. The control room is locked, and the attacker left clues in encrypted messages, network logs, a code repository and a database. Each phase is one security layer the teams must break through.*

Art direction: **cyber-noir incident-response console**. Think a real SOC (security operations centre) dashboard crossed with a heist film title sequence. It should feel tense, precise and cinematic, but readable at a glance.

### Design quality bar (strict)

Avoid the usual signs of a generated app:

- No purple-to-blue gradient hero, no default Tailwind or shadcn look, no emoji as icons, no stock card-grid-with-rounded-shadow layout, no lorem ipsum, no centred-everything layouts.
- Build a real **design system** first: design tokens (colour, spacing scale, type scale, radii, elevation, motion durations and easings) defined once as CSS variables and reused everywhere.
- Palette: deep navy-black base (around `#0a0e1a`), one dominant signal colour (neon green `#00ff9c`), one secondary (cyan `#00e5ff`), and a restrained alert red (`#ff2e63`) used only for errors, penalties and the final countdown. Keep contrast WCAG AA or better.
- Typography: a distinctive display face for headings (for example Orbitron, Rajdhani or Space Grotesk) and a monospace for body and data (JetBrains Mono or IBM Plex Mono). Define a proper type scale with tight, intentional line heights. Self-host fonts.
- Layout: strong grid, deliberate asymmetry, generous whitespace, clear hierarchy. Terminal-style panels with thin 1px borders, corner brackets, subtle noise and scanline texture, not heavy glow everywhere.
- Icons: a single consistent set (Lucide or Phosphor), or custom inline SVG.
- Motion: purposeful and fast (150 to 400 ms), using Framer Motion or GSAP. Examples: typed story intros, glitch on wrong answer, a layer-by-layer "firewall cracking" progress visual, count-up scores, a master-code assembling slot by slot. Respect `prefers-reduced-motion`.
- Sound: short UI sounds via Howler.js (correct, wrong, hint, tick, card reveal, victory), with a mute toggle. Use free licensed sounds and list credits in a `CREDITS.md`.
- Background: a tasteful matrix-rain or data-stream canvas that is low-contrast, pauses when the tab is hidden, and never hurts readability or performance.
- Fully responsive. Phone-first for teams (360px width and up), large-screen-first for the leaderboard (1080p and 4K projector).
- Accessibility: keyboard navigable, visible focus states, ARIA labels, no information conveyed by colour alone.

Before writing UI code, produce a short `DESIGN.md` documenting the tokens, components and motion rules, then follow it.

## 3. Tech stack (adjust only if you have a clearly better reason, and say why)

- **Frontend:** React + Vite + TypeScript, Tailwind CSS (extended with the custom tokens, not left at defaults), Framer Motion, Howler.js, canvas-confetti, Lucide icons.
- **Backend:** Node.js + Express + Socket.IO + SQLite (better-sqlite3). It must run on one laptop on local Wi-Fi with no internet needed during the event. Include `npm run dev`, `npm run build` and `npm start`, plus a README with setup steps and how to share the local URL or QR code with teams.
- **Real-time:** Leaderboard, timers, card effects (sabotage, steal) and admin changes update live over WebSockets.

## 4. Content must be fully replaceable (important)

All event content lives in editable files. **Nothing about questions, answers, hints, clues, timers or scoring may be hard-coded in components.**

Create these files at the project root in `/content`:

1. `/content/questions.json` for phases, questions, answers, hints and clues.
2. `/content/config.json` for scoring, timings, wildcard cards and the final bonuses.
3. `/content/README.md` explaining in plain language how a non-developer replaces the content, including the validation rules.

Requirements:

- Load and validate the files on server start with a schema (Zod or similar). If something is wrong, print a clear, human-readable error naming the file, phase and question.
- Support **any number of phases and questions per phase**, not just 5 phases of 2 questions.
- Support **version A/B variants** per question so neighbouring teams get different numbers. Assign the version per team at random, or via the admin panel.
- Support answer types: `text` (case-insensitive, trimmed, with optional list of accepted alternatives), `number`, and `choice`.
- **Answers are checked on the server only.** They must never be sent to the browser, shipped in the bundle, or visible in network responses.
- Add `npm run content:check` that validates the content and prints a summary table (phases, questions, versions, hints, clue chain).
- Hot-reload content in dev mode, and provide an admin button "Reload content" for use in production.

### Starting `/content/questions.json` (dummy data to be replaced)

```json
{
  "storyIntro": "Technopolis is under cyber-attack. The control room is locked. Break each security layer to restore the grid.",
  "phases": [
    {
      "id": 1,
      "title": "Decryption",
      "subtitle": "The Intercepted Message",
      "context": "The attacker's messages were intercepted. Decode them to learn what he targeted.",
      "timeLimitSec": 480,
      "clue": { "label": "First letter of the decoded message", "value": "A" },
      "questions": [
        {
          "id": "p1q1",
          "type": "text",
          "variants": {
            "A": { "prompt": "Decode this Caesar cipher (shift 1): `BMQIB`", "answer": "ALPHA", "alternatives": [] },
            "B": { "prompt": "Decode this Caesar cipher (shift 2): `CNRJC`", "answer": "ALPHA", "alternatives": [] }
          },
          "hints": ["The shift is a small number.", "Move each letter back by the shift."]
        },
        {
          "id": "p1q2",
          "type": "text",
          "variants": {
            "A": { "prompt": "Decode this Base64 string: `QkVUQQ==`", "answer": "BETA", "alternatives": [] },
            "B": { "prompt": "Decode this Base64 string: `R0FNTUE=`", "answer": "GAMMA", "alternatives": [] }
          },
          "hints": ["Base64 strings often end in `=`.", "Use any online Base64 decoder."]
        }
      ]
    },
    {
      "id": 2,
      "title": "Computer Networks",
      "subtitle": "Trace the Attacker",
      "context": "The attacker connected through a secure web service. Identify its port and the size of his network.",
      "timeLimitSec": 480,
      "clue": { "label": "The secure web port", "value": "443" },
      "questions": [
        {
          "id": "p2q1",
          "type": "number",
          "variants": {
            "A": { "prompt": "Which port does HTTPS use by default?", "answer": "443" },
            "B": { "prompt": "Which port does HTTP use by default?", "answer": "80" }
          },
          "hints": ["Think of the secure web port."]
        },
        {
          "id": "p2q2",
          "type": "number",
          "variants": {
            "A": { "prompt": "How many usable hosts are in a /24 network?", "answer": "254" },
            "B": { "prompt": "How many usable hosts are in a /25 network?", "answer": "126" }
          },
          "hints": ["Usable hosts = 2^(host bits) - 2."]
        }
      ]
    },
    {
      "id": 3,
      "title": "Git and Linux",
      "subtitle": "Repository Forensics",
      "context": "A developer's repository was hacked. Investigate the commit history and the server logs.",
      "timeLimitSec": 600,
      "clue": { "label": "The leaked key", "value": "0000" },
      "questions": [
        {
          "id": "p3q1",
          "type": "text",
          "variants": {
            "A": {
              "prompt": "Which key was leaked in this history?\n```\na1b2c3 Add login page\nd4e5f6 temp fix - admin key 0000\n9f8e7d Update readme\n```",
              "answer": "0000"
            },
            "B": {
              "prompt": "Which key was leaked in this history?\n```\n1a2b3c Init project\n4d5e6f remove debug, key 1111\n7a8b9c Add tests\n```",
              "answer": "1111"
            }
          },
          "hints": ["Look for the suspicious 'temp' or 'key' commit message."]
        },
        {
          "id": "p3q2",
          "type": "number",
          "variants": {
            "A": { "prompt": "`log.txt` contains 3 lines with the word ERROR. How many lines does `grep ERROR log.txt` print?", "answer": "3" },
            "B": { "prompt": "`log.txt` contains 5 lines with the word ERROR. How many lines does `grep ERROR log.txt` print?", "answer": "5" }
          },
          "hints": ["`grep` prints every line containing the word."]
        }
      ]
    },
    {
      "id": 4,
      "title": "Programming",
      "subtitle": "Fix the Control Software",
      "context": "The grid software was tampered with. Repair it to restore the system.",
      "timeLimitSec": 600,
      "clue": { "label": "Correct program output", "value": "10" },
      "questions": [
        {
          "id": "p4q1",
          "type": "number",
          "variants": {
            "A": {
              "prompt": "This should print the sum of 1 to 4 but prints 6. After fixing it, what does it print?\n```python\ntotal = 0\nfor i in range(1, 4):\n    total += i\nprint(total)\n```",
              "answer": "10"
            },
            "B": {
              "prompt": "This should print the sum of 1 to 5 but prints 10. After fixing it, what does it print?\n```python\ntotal = 0\nfor i in range(1, 5):\n    total += i\nprint(total)\n```",
              "answer": "15"
            }
          },
          "hints": ["`range` stops before its second value."]
        },
        {
          "id": "p4q2",
          "type": "number",
          "variants": {
            "A": { "prompt": "Sum of the numbers from 1 to 10 that are divisible by 3 or 5?", "answer": "33" },
            "B": { "prompt": "Sum of the numbers from 1 to 12 that are divisible by 2 or 3?", "answer": "42" }
          },
          "hints": ["List the matching numbers first, then add them."]
        }
      ]
    },
    {
      "id": 5,
      "title": "SQL and Binary",
      "subtitle": "The Final Breach",
      "context": "The last layer is the attacker's database and the door keypad.",
      "timeLimitSec": 600,
      "clue": { "label": "Keypad code in decimal", "value": "13" },
      "questions": [
        {
          "id": "p5q1",
          "type": "text",
          "variants": {
            "A": {
              "prompt": "Table `users`: (Asha, guest), (Ravi, admin), (Kiran, guest), (Meena, staff). What does `SELECT name FROM users WHERE role = 'admin';` return?",
              "answer": "Ravi"
            },
            "B": {
              "prompt": "Table `users`: (Dev, staff), (Isha, admin), (Om, guest). What does `SELECT name FROM users WHERE role = 'staff';` return?",
              "answer": "Dev"
            }
          },
          "hints": ["The query filters rows by the role column."]
        },
        {
          "id": "p5q2",
          "type": "number",
          "variants": {
            "A": { "prompt": "The keypad shows binary `1101`. What is the decimal code?", "answer": "13" },
            "B": { "prompt": "The keypad shows binary `1011`. What is the decimal code?", "answer": "11" }
          },
          "hints": ["From the right, place values are 1, 2, 4, 8."]
        }
      ]
    }
  ],
  "wildcard": {
    "unlocksAfterPhase": 2,
    "timeLimitSec": 300,
    "variants": {
      "A": { "prompt": "Decode this binary to text: `01001000 01001001`", "answer": "HI" },
      "B": { "prompt": "Decode this binary to text: `01001111 01001011`", "answer": "OK" }
    }
  },
  "masterCode": {
    "format": "{p1}-{p2}-{p3}-{p4}-{p5}",
    "note": "Built automatically from each phase's clue.value, in phase order. The variant clue values may differ per version: see the 'clueByVariant' option in /content/README.md."
  }
}
```

The dummy data above is a placeholder. Implement the `clueByVariant` option (an optional `clue.values: { "A": "...", "B": "..." }` map) so the master code stays correct for each variant, and document it.

### Starting `/content/config.json`

```json
{
  "eventName": "Operation Blackout",
  "scoring": {
    "correct": 5,
    "hintPenalty": 2,
    "wrong": -1,
    "wildcardWrong": -5,
    "maxLossFromSabotageAndSteal": 10
  },
  "phaseBufferSec": 300,
  "finalBonuses": [10, 7, 5],
  "cards": [
    { "id": "bonus", "label": "Bonus", "effect": "gain", "value": 10, "weight": 2 },
    { "id": "sabotage", "label": "Sabotage", "effect": "target_lose", "value": 5, "weight": 2 },
    { "id": "steal", "label": "Steal", "effect": "steal_from_above", "value": 5, "weight": 2 },
    { "id": "shield", "label": "Shield", "effect": "block_next_penalty", "value": 1, "weight": 2 },
    { "id": "timefreeze", "label": "Time Freeze", "effect": "add_time_sec", "value": 180, "weight": 2 },
    { "id": "backfire", "label": "Backfire", "effect": "lose", "value": 3, "weight": 1 }
  ]
}
```

## 5. Screens and features

### Team app (mobile-first)

1. **Join:** team name and event code. A cinematic intro with the typed story, a "Begin Operation" button, and a version (A/B) assigned silently.
2. **Mission hub:** a vertical "firewall layers" visual. Locked, active and cleared phases show distinct states. The wildcard appears after the configured phase.
3. **Phase screen:** typed context intro, a visible countdown (turns red and pulses under 60s), the questions with proper code blocks (syntax-styled monospace, copy button), an answer input with instant feedback, and a hint button that clearly warns about the point cost before revealing. Show hints used, score delta and the clue earned on completion.
4. **Wildcard:** a sealed-envelope animation, then the question. On a correct answer, a card-draw reveal animation. Apply card effects through the server (including Sabotage target selection and the loss cap).
5. **Clue vault:** collected clues fill the master code slots live. When complete, the team enters the master code and gets the "GRID RESTORED" finale with confetti, rank and bonus.
6. **Score strip:** always-visible score, rank and timer, with animated count changes.

### Projector leaderboard (`/board`)

Large-format, auto-updating, dark, readable from 10 metres. Animated rank changes, per-team progress bars showing phases cleared, a recent-events ticker ("Team Nova drew SABOTAGE"), and a clean "event paused" and "final results" mode. No scrolling, so auto-paginate if there are many teams.

### Admin panel (`/admin`, password protected)

Start, pause and resume the event, and start each phase for everyone or per team. Manually adjust scores with a required reason and an audit log. See hint usage, wrong attempts and phase progress per team. Reassign a team's version, reset a team, reload content, export results to CSV, and a "kill switch" to freeze the board.

## 6. Game rules to implement exactly

- Scoring comes from `config.json`: +5 correct, -2 per hint used, -1 per wrong answer, -5 for a wrong wildcard answer.
- A question can be answered correctly only once. Limit rapid-fire guessing with a short cooldown after wrong answers.
- Server-authoritative timers. If a phase timer ends, lock the phase and move on. Client clocks are for display only.
- Wildcard rules: correct answer draws a weighted random card. Cards: Bonus +10, Sabotage (another team loses 5), Steal (take 5 from the team ranked directly above), Shield (blocks one penalty or sabotage), Time Freeze (+3 minutes on the current timer), Backfire (lose 3).
- A team can lose at most 10 points in total to sabotage and steal. Shield consumes itself when it blocks something.
- Final unlock: the first three teams to submit the correct master code get +10, +7, +5.
- Log every scoring event (who, what, why, when) in SQLite for the audit trail.

## 7. Security and reliability

- Answers and the master code are validated only on the server. Never expose them in any API response, bundle or WebSocket payload.
- Rate-limit answer attempts per team. Sanitise all input. Admin routes need authentication (password from `.env`).
- Persist all state in SQLite so a server restart mid-event loses nothing. Reconnecting clients must resume exactly where they were.
- Handle two devices on one team, and a team refreshing the page, gracefully.
- Test with at least 30 simulated concurrent teams.

## 8. Quality process (do all of this)

1. Write a short plan and the `DESIGN.md` first.
2. Build the design system and core components, then the screens.
3. Run the app and **review it in the browser at phone, laptop and projector sizes**. Take screenshots, critique the visuals honestly against the quality bar in section 2, and iterate until it looks professionally designed.
4. Add automated tests for the scoring engine, the wildcard cap logic and the answer validation.
5. Run a full playthrough with dummy teams, including a sabotage and a steal, and fix any bugs.
6. Check performance: smooth 60fps animations on a mid-range phone, a small bundle, and lazy-loaded heavy assets.

## 9. Deliverables

- The full working app, with a clean folder structure and typed code.
- `/content/questions.json`, `/content/config.json` and `/content/README.md` (dummy data included).
- `DESIGN.md`, `README.md` (setup, running on local Wi-Fi, QR code for teams, event-day checklist) and `CREDITS.md`.
- A `.env.example`, the `npm run content:check` script and a seed script that creates 6 demo teams for testing the leaderboard.

Do not stop at a rough prototype. Finish with a polished, tested, event-ready build, and summarise any decisions or trade-offs you made at the end.
