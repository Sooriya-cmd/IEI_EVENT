# Operation Blackout — Design System (`DESIGN.md`)

## 1. Art Direction
**Cyber-Noir Incident-Response Console**: A high-tension SOC (Security Operations Centre) dashboard crossed with a heist-film title sequence. High contrast, thin 1px structural borders, tactical corner brackets, subtle scanline/noise texture, and restrained neon signal accents. No purple-blue gradients, no generic rounded card grids, no emoji icons.

## 2. Design Tokens (CSS Variables)
Defined in `client/src/styles/tokens.css` and mapped into Tailwind CSS:

### Color Palette
- `--bg-void`: `#060911` (deepest canvas / projector base)
- `--bg-base`: `#0a0e1a` (primary background)
- `--bg-surface`: `#101626` (panel surface)
- `--bg-elevated`: `#161f33` (interactive / modal surface)
- `--border-subtle`: `rgba(0, 229, 255, 0.14)` (1px structural hairline)
- `--border-strong`: `rgba(0, 255, 156, 0.38)` (active / focused border)
- `--signal-primary`: `#00ff9c` (neon green — cleared, active action, primary signal)
- `--signal-secondary`: `#00e5ff` (cyan — telemetry, info, code blocks, secondary accents)
- `--signal-warn`: `#ffb800` (amber — hints, cooldowns, pause state)
- `--signal-danger`: `#ff2e63` (alert red — errors, penalties, <60s countdown, freeze)
- `--text-primary`: `#e8f0fe` (WCAG AAA on `#0a0e1a`)
- `--text-secondary`: `#8fa3bf` (WCAG AA on `#0a0e1a`)
- `--text-muted`: `#5b6e8a` (non-critical metadata)

### Typography (Self-Hosted)
- **Display**: `'Orbitron', sans-serif` (`@fontsource/orbitron`) — uppercase tactical headers, phase titles, rank numbers, countdowns.
- **Mono / Body**: `'JetBrains Mono', monospace` (`@fontsource/jetbrains-mono`) — all terminal copy, code blocks, inputs, tables, telemetry.
- **Type Scale**:
  - `--text-xs`: `0.75rem` (12px, line-height 1.4)
  - `--text-sm`: `0.875rem` (14px, line-height 1.5)
  - `--text-base`: `1rem` (16px, line-height 1.55)
  - `--text-lg`: `1.125rem` (18px, line-height 1.35)
  - `--text-xl`: `1.5rem` (24px, line-height 1.2)
  - `--text-2xl`: `2.25rem` (36px, line-height 1.1)
  - `--text-board`: `clamp(1.25rem, 2vw, 2.5rem)` (projector scale)

### Spacing, Radii & Elevation
- Spacing scale: 4px base (`4, 8, 12, 16, 24, 32, 48, 64`).
- Radii: sharp tactical corners `--radius-none: 0px`, `--radius-sm: 2px`, `--radius-md: 4px`.
- Elevation: 1px borders + subtle inset highlight + optional restrained glow (`0 0 18px rgba(0, 255, 156, 0.12)`) only on active focal elements.

### Motion Rules
- Fast & purposeful: `--dur-fast: 150ms`, `--dur-base: 260ms`, `--dur-slow: 400ms`.
- Easing: `--ease-tactical: cubic-bezier(0.22, 1, 0.36, 1)`.
- Key interactions: typed story intro, horizontal glitch-shake on wrong answer, firewall layer crack progress, animated score count-up, slot-by-slot master code assembly, sealed envelope → card flip reveal.
- `prefers-reduced-motion: reduce` and explicit user "Reduce Motion" toggle disable canvas rain, glitch shakes, and non-essential transitions.

## 3. Core Components
- **TacticalPanel**: 1px bordered container with SVG/CSS corner brackets, optional header bar with status LED.
- **TerminalButton**: Sharp-edged action button with keyboard focus ring (`2px solid #00e5ff`), loading state, and audio feedback.
- **MatrixRainCanvas**: Low-opacity (`0.08`) background stream; auto-pauses when `document.hidden` or reduced-motion is active.
- **ScoreStrip**: Sticky top telemetry bar (Team, Rank, Score, Active Timer, Mute/Motion toggles).
- **FirewallLayers**: Vertical security layer stack showing `LOCKED`, `ACTIVE`, `CLEARED`, `EXPIRED` states with non-color icon/text badges.
- **CodeBlock**: Monospace snippet with line numbers and one-click copy button.
