# Carom

Carom is a neon, top-down paddle duel for the browser. Two paddles face each
other across a dark field while a single ball ricochets between them, off the
top and bottom walls, and off a pair of fixed obstacles in the middle of the
field. A player scores when the ball passes the far edge behind their
opponent's paddle.

Carom is a duel of angles. Its defining mechanic is **spin**: the motion of a
paddle at the moment it strikes the ball curves the ball's flight afterward, so
skilled play is about shaping the ball's path rather than simply blocking it.
The fixed obstacles turn the open field into a bank-shot puzzle.

The game runs entirely in the browser — real Canvas 2D graphics, a fixed-timestep
physics loop, an AI opponent, local two-player mode, synthesized audio, and a
deterministic, steppable core exposed on `window.__carom` for debugging and
automation. No backend, no accounts, no network calls at runtime, no external
art or audio files.

## Tech

- **TypeScript** + **Vite**. Canvas 2D rendering.
- A render-free, deterministic simulation core on a fixed 120 Hz timestep,
  seeded RNG, decoupled from the renderer and the wall clock.
- Web Audio API for the blips (no audio files).
- Static build: `npm ci && npm run build` emits a self-contained static site to
  `dist/` (with `index.html` at its root) that runs when served from the root of
  any static file server.

## Install

```bash
npm ci
```

## Run in development

```bash
npm run dev
```

Then open the URL Vite prints (default `http://localhost:5173`).

## Production build

```bash
npm run build      # outputs the static site to dist/
npm run preview     # serves dist/ locally for a smoke check (http://localhost:4173)
```

`npm ci && npm run build` is the complete build: it produces `dist/index.html`
and assets, ready to deploy to any static host as-is.

## Controls

### Solo (single player vs. AI)

- **W / S** or **↑ / ↓** — move your paddle (left).
- **Esc** or **P** — pause.
- **M** — mute / unmute.

### Versus (two local players)

- **Player 1 (left):** **W / S**
- **Player 2 (right):** **↑ / ↓**
- **Esc** or **P** — pause. **M** — mute.

### Menus

- **↑ / ↓** (or **W / S**) — move the selection.
- **Enter** or **Space** — confirm.
- **Esc** — back.

## Rules

- First to **11** points wins, and the winner must lead by **2**. At 10–10 play
  continues until one player is two points ahead.
- A paddle hit multiplies the ball's speed by **1.04** (capped at 980 px/s).
- The ball leaves a motion trail that traces its recent path, so its speed and
  spin are legible in motion.

## Debug and automation (`window.__carom`)

The game exposes a deterministic, steppable surface on `window.__carom`:

- `reset({ seed })` — return to the title state; optional `seed` reseeds all
  randomness. Switches to manual stepping.
- `step(ticks)` — advance the simulation by exactly `ticks` whole 120 Hz steps
  (non-negative integer). Switches to manual stepping.
- `setAutoStep(enabled)` — hand the clock back to the animation loop (`true`)
  or return to manual stepping via `step` (`false`).
- `snapshot()` — a plain, JSON-serializable read of the game state (screen,
  mode, scores, paddles, ball, `simTime`, …).
- `startMatch("solo" | "versus")`, `serve()`, `setScore(p1, p2)`,
  `setPaddle("left" | "right", { cy?, vy? })`, `setBall(0, { x?, y?, vx?, vy?, spin? })`,
  `setAiControl(boolean)` — pose and drive the world through the real systems.
- `keyDown(code)`, `keyUp(code)`, `press(code)` — inject keyboard input through
  the real key bindings.

A read-only **debug overlay** is toggled with the backtick key (`` ` ``), off by
default. It draws the live internal state (screen, mode, scores, ball and
paddle figures) over the running game.

## Project layout

```
src/
  sim.ts       # deterministic, render-free core: physics, spin, collisions,
               # serving, scoring, AI, match flow, and the __carom operations
  render.ts     # Canvas 2D renderer (field, glow, trail, HUD, screens, debug overlay)
  audio.ts     # Web Audio synthesis (blips + mute)
  rng.ts       # seeded mulberry32 PRNG
  main.ts      # canvas, resize/letterbox, fixed-timestep loop, input, window.__carom
index.html     # Vite entry
vite.config.ts # build config (outputs dist/)
scripts/capture-proof.mjs  # captures the proof/ artifacts via Playwright
proof/         # proof-of-implementation captures (PNGs + rally.webm)
specs/         # the design specification
```
