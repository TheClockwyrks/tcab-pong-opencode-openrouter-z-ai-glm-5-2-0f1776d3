// Carom — deterministic, render-free simulation core.
//
// All gameplay lives here: the field state, paddles, the single ball, the
// fixed-timestep physics (spin, collisions, serving), scoring and match flow,
// and the AI opponent. The core advances only by stepping the simulation; it
// never reads from the canvas, requestAnimationFrame, or the wall clock. Any
// randomness runs off the seeded `Rng`, so a reseed plus the same sequence of
// steps reaches the same state every time.
//
// The simulation runs on a fixed 120 Hz timestep. `step(ticks)` advances by a
// whole number of those ticks. A renderer drives the same `tick()` from the
// animation loop when the game is in real-time ("auto-step") mode.

import { Rng } from "./rng";
import type { AudioEngine } from "./audio";

export type Screen =
  | "title"
  | "howto"
  | "countdown"
  | "playing"
  | "paused"
  | "matchover";
export type Mode = "solo" | "versus";
export type Side = "left" | "right";

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  held: boolean;
}

export interface Paddle {
  cy: number;
  vy: number; // actual vertical velocity this step (px/s)
  // Driver-posed persistent velocity. When the paddles are under driver control
  // the paddle moves at this speed every step until changed.
  posedVy: number;
}

export interface Snapshot {
  version: 1;
  screen: Screen;
  mode: Mode;
  score: { p1: number; p2: number };
  winner: Side | null;
  muted: boolean;
  paddles: { left: { cy: number; vy: number }; right: { cy: number; vy: number } };
  ball: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    speed: number;
    spin: number;
    held: boolean;
  };
  simTime: number;
}

// ---- Field constants (logical pixels, 1280 x 720) ---------------------------
export const FIELD_W = 1280;
export const FIELD_H = 720;
export const PADDLE_W = 16;
export const PADDLE_H = 110;
export const PADDLE_HALF_H = 55;
export const BALL_R = 11;
export const OBSTACLE_W = 20;
export const OBSTACLE_H = 140;
export const OBST_HALF_W = 10;
export const OBST_HALF_H = 70;
export const OBSTACLES = [
  { cx: 490, cy: 220 },
  { cx: 790, cy: 500 }
] as const;
export const LEFT_PADDLE_X = 48; // left face
export const RIGHT_PADDLE_X = 1232; // right face
export const LEFT_PADDLE_HIT = 64; // hitting face (right side of left paddle)
export const RIGHT_PADDLE_HIT = 1216; // hitting face (left side of right paddle)
export const PADDLE_MIN_CY = 55;
export const PADDLE_MAX_CY = 665;
export const PLAYER_SPEED = 720;
export const AI_MAX_SPEED = 560;
export const AI_REACTION = 0.12; // seconds
export const AI_DEADZONE = 10;
export const AI_EASE_SPEED = 280;
export const SERVE_SPEED = 520;
export const SPEED_MULT = 1.04;
export const SPEED_CAP = 980;
export const SPIN_GAIN = 0.85;
export const SPIN_CAP = 900;
export const SPIN_HALF_LIFE = 0.8; // seconds
export const COUNTDOWN_TIME = 1.0; // seconds
export const WIN_SCORE = 11;
export const WIN_MARGIN = 2;
export const MAX_SPIN_THETA_DEG = 55;

const DT = 1 / 120;
export const FIXED_DT = DT;

// Trail sample for the renderer (kept here so stepping populates it; the
// renderer only reads).
export interface TrailSample {
  x: number;
  y: number;
  t: number;
}
export const TRAIL_WINDOW = 0.13; // seconds of recent travel kept for the trail
const TRAIL_CAP = 64; // hard cap on stored samples

export interface StartOptions {
  seed?: number;
}

export class Sim {
  // Screen / mode flow.
  screen: Screen = "title";
  mode: Mode = "solo";
  winner: Side | null = null;
  pausedFrom: Screen = "playing";
  menuIndex = 0;
  menuItems = ["SOLO", "VERSUS", "HOW TO PLAY"];
  pauseIndex = 0;
  pauseItems = ["RESUME", "RESTART", "QUIT TO MENU"];
  matchOverIndex = 0;
  matchOverItems = ["PLAY AGAIN", "MENU"];

  // Score.
  score = { p1: 0, p2: 0 };

  // Entities.
  paddles = {
    left: { cy: 360, vy: 0, posedVy: 0 } as Paddle,
    right: { cy: 360, vy: 0, posedVy: 0 } as Paddle
  };
  ball: Ball = { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true };

  // Serve / countdown.
  serveDir: Side = "left"; // direction the next serve travels (toward receiver)
  countdown = COUNTDOWN_TIME;

  // Simulation bookkeeping.
  simTime = 0;
  rng: Rng;
  autoStep = true;
  driverControl = false; // when true, paddles follow posed velocities, not keys/AI
  aiControl = false; // in solo, hand the right paddle back to the AI
  muted = false;

  // AI internal.
  private aiTargetY = 360;
  private aiBallApproach = 360; // delayed ball-y for the reaction time

  // Held keyboard codes (movement keys read from this set).
  heldKeys = new Set<string>();

  // Trail.
  trail: TrailSample[] = [];

  audio: AudioEngine;

  constructor(audio: AudioEngine, seed = 0x9e3779b9) {
    this.audio = audio;
    this.rng = new Rng(seed);
  }

  // ---- Snapshot -----------------------------------------------------------
  snapshot(): Snapshot {
    const b = this.ball;
    const speed = Math.hypot(b.vx, b.vy);
    return {
      version: 1,
      screen: this.screen,
      mode: this.mode,
      score: { p1: this.score.p1, p2: this.score.p2 },
      winner: this.winner,
      muted: this.muted,
      paddles: {
        left: { cy: this.paddles.left.cy, vy: this.paddles.left.vy },
        right: { cy: this.paddles.right.cy, vy: this.paddles.right.vy }
      },
      ball: {
        x: b.x,
        y: b.y,
        vx: b.vx,
        vy: b.vy,
        speed,
        spin: b.spin,
        held: b.held
      },
      simTime: this.simTime
    };
  }

  // ---- Top-level transitions used by the API and the UI -------------------
  reset(options?: StartOptions): void {
    if (options && typeof options.seed === "number") {
      this.rng.reseed(options.seed);
    }
    this.screen = "title";
    this.mode = "solo";
    this.winner = null;
    this.menuIndex = 0;
    this.pauseIndex = 0;
    this.matchOverIndex = 0;
    this.score = { p1: 0, p2: 0 };
    this.paddles.left.cy = 360;
    this.paddles.left.vy = 0;
    this.paddles.left.posedVy = 0;
    this.paddles.right.cy = 360;
    this.paddles.right.vy = 0;
    this.paddles.right.posedVy = 0;
    this.ball = { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true };
    this.serveDir = "left";
    this.countdown = COUNTDOWN_TIME;
    this.simTime = 0;
    this.aiTargetY = 360;
    this.aiBallApproach = 360;
    this.driverControl = false;
    this.aiControl = false;
    this.heldKeys.clear();
    this.trail.length = 0;
    this.autoStep = false;
  }

  // Common match setup: fresh scores, paddles at center, ball held for the
  // pre-serve countdown, first serve toward player one.
  private setupMatch(mode: Mode): void {
    this.mode = mode;
    this.winner = null;
    this.score = { p1: 0, p2: 0 };
    this.paddles.left.cy = 360;
    this.paddles.left.vy = 0;
    this.paddles.left.posedVy = 0;
    this.paddles.right.cy = 360;
    this.paddles.right.vy = 0;
    this.paddles.right.posedVy = 0;
    this.aiTargetY = 360;
    this.aiBallApproach = 360;
    this.serveDir = "left"; // first serve travels toward player one
    this.countdown = COUNTDOWN_TIME;
    this.ball = { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true };
    this.trail.length = 0;
    this.screen = "countdown";
    this.aiControl = false;
  }

  // Normal play path: the keyboard (and, in Solo, the AI) drives the paddles and
  // the animation loop drives the clock. Used when a player starts a match from
  // the menu, restarts, or plays again after a match.
  enterMatch(mode: Mode): void {
    this.setupMatch(mode);
    this.driverControl = false;
    this.autoStep = true;
  }

  // Driver path (the `__carom` automation API): starts a real match exactly as
  // choosing it from the menu would, but puts the paddles under caller control
  // and switches to manual stepping so `step` is the only thing that moves the
  // simulation.
  startMatch(mode: Mode): void {
    this.setupMatch(mode);
    this.driverControl = true;
    this.heldKeys.clear();
    this.autoStep = false;
  }

  // Launch the held ball now. Ends the countdown immediately; on a live rally,
  // re-serves from the center toward the current serve direction.
  serve(): void {
    if (this.screen === "countdown" || this.screen === "playing") {
      this.launchServe();
      this.screen = "playing";
      this.driverControl = true;
    }
  }

  setScore(p1: number, p2: number): void {
    this.score.p1 = Math.max(0, Math.floor(p1));
    this.score.p2 = Math.max(0, Math.floor(p2));
    this.driverControl = true;
  }

  setPaddle(side: Side, state: { cy?: number; vy?: number }): void {
    const p = side === "left" ? this.paddles.left : this.paddles.right;
    if (typeof state.cy === "number") {
      p.cy = clamp(state.cy, PADDLE_MIN_CY, PADDLE_MAX_CY);
    }
    if (typeof state.vy === "number") {
      p.posedVy = state.vy;
    }
    this.driverControl = true;
  }

  setBall(
    index: number,
    state: { x?: number; y?: number; vx?: number; vy?: number; spin?: number }
  ): void {
    if (index !== 0) return;
    const b = this.ball;
    if (typeof state.x === "number") b.x = state.x;
    if (typeof state.y === "number") b.y = state.y;
    if (typeof state.vx === "number") b.vx = state.vx;
    if (typeof state.vy === "number") b.vy = state.vy;
    if (typeof state.spin === "number") b.spin = state.spin;
    b.held = false;
    this.driverControl = true;
  }

  setAiControl(enabled: boolean): void {
    if (this.mode !== "solo") return;
    this.aiControl = !!enabled;
    this.driverControl = true;
  }

  // ---- Stepping ----------------------------------------------------------
  // Advance the simulation by exactly `ticks` whole fixed steps. Switches to
  // manual stepping (wall clock stops feeding the sim).
  step(ticks: number): void {
    if (!Number.isInteger(ticks) || ticks < 0) {
      throw new TypeError("step(ticks) requires a non-negative integer");
    }
    this.autoStep = false;
    for (let i = 0; i < ticks; i++) this.tick();
  }

  setAutoStep(enabled: boolean): void {
    this.autoStep = !!enabled;
  }

  // One fixed simulation tick. Called by `step` (manual) and by the renderer's
  // accumulator (auto-step). Only the live field (a rally or its countdown)
  // advances; menu/pause/matchover screens are inert to stepping.
  tick(): void {
    const s = this.screen;
    if (s === "countdown") {
      this.simTime += DT;
      this.movePaddles(DT);
      this.countdown -= DT;
      this.recordTrail();
      if (this.countdown <= 0) {
        this.launchServe();
        this.screen = "playing";
      }
    } else if (s === "playing") {
      this.simTime += DT;
      this.movePaddles(DT);
      this.physicsStep(DT);
      this.recordTrail();
    }
    // Menu / pause / matchover screens are inert to stepping: stepping neither
    // advances the field nor moves the clock.
  }

  // ---- Paddles -----------------------------------------------------------
  private movePaddles(dt: number): void {
    // Left paddle.
    if (this.driverControl) {
      this.drivePaddle(this.paddles.left, dt);
    } else {
      this.keyboardPaddle(this.paddles.left, "KeyW", "KeyS", dt);
    }
    // Right paddle.
    if (this.driverControl) {
      if (this.mode === "solo" && this.aiControl) {
        this.aiPaddle(dt);
      } else {
        this.drivePaddle(this.paddles.right, dt);
      }
    } else {
      if (this.mode === "solo") {
        this.aiPaddle(dt);
      } else {
        this.keyboardPaddle(this.paddles.right, "ArrowUp", "ArrowDown", dt);
      }
    }
  }

  private drivePaddle(p: Paddle, dt: number): void {
    p.vy = p.posedVy;
    p.cy = clamp(p.cy + p.vy * dt, PADDLE_MIN_CY, PADDLE_MAX_CY);
  }

  private keyboardPaddle(
    p: Paddle,
    upCode: string,
    downCode: string,
    dt: number
  ): void {
    const up = this.heldKeys.has(upCode);
    const down = this.heldKeys.has(downCode);
    let vy = 0;
    if (up && !down) vy = -PLAYER_SPEED;
    else if (down && !up) vy = PLAYER_SPEED;
    p.vy = vy;
    p.cy = clamp(p.cy + p.vy * dt, PADDLE_MIN_CY, PADDLE_MAX_CY);
  }

  private aiPaddle(dt: number): void {
    const p = this.paddles.right;
    const b = this.ball;
    // React with a short delay: the target eases toward the ball's y when the
    // ball is approaching, and toward center when it's moving away.
    if (!b.held && b.vx > 0) {
      // First-order response with time constant AI_REACTION.
      const k = 1 - Math.exp(-dt / AI_REACTION);
      this.aiBallApproach += (b.y - this.aiBallApproach) * k;
      this.aiTargetY += (this.aiBallApproach - this.aiTargetY) * k;
    } else {
      // Ease back toward center when the ball is moving away or held.
      const k = 1 - Math.exp(-dt / 0.5);
      this.aiTargetY += (360 - this.aiTargetY) * k;
    }
    const diff = this.aiTargetY - p.cy;
    let vy = 0;
    if (Math.abs(diff) > AI_DEADZONE) {
      vy = Math.sign(diff) * AI_MAX_SPEED;
      // Don't overshoot the target within a step.
      const maxStep = Math.abs(diff) - AI_DEADZONE;
      if (Math.abs(vy) * dt > maxStep) vy = Math.sign(vy) * (maxStep / dt);
    }
    p.vy = vy;
    p.cy = clamp(p.cy + p.vy * dt, PADDLE_MIN_CY, PADDLE_MAX_CY);
  }

  // ---- Physics -----------------------------------------------------------
  private physicsStep(dt: number): void {
    const b = this.ball;
    if (b.held) return;

    // 1. Apply spin acceleration (lateral to direction of travel) and keep
    //    speed constant, since the acceleration is perpendicular to velocity.
    const speed0 = Math.hypot(b.vx, b.vy);
    if (speed0 > 1e-6 && Math.abs(b.spin) > 1e-6) {
      const inv = 1 / speed0;
      // Perpendicular to velocity (rotated +90deg in screen coords): (-vy, vx).
      const ax = -b.vy * inv * b.spin;
      const ay = b.vx * inv * b.spin;
      b.vx += ax * dt;
      b.vy += ay * dt;
      // Renormalize to preserve speed (lateral accel doesn't change speed).
      const ns = Math.hypot(b.vx, b.vy);
      if (ns > 1e-6) {
        const f = speed0 / ns;
        b.vx *= f;
        b.vy *= f;
      }
    }

    // 2. Advance position.
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    // 3. Resolve collisions.
    this.resolveWalls();
    this.resolveObstacles();
    this.resolvePaddles();

    // 4. Spin decay (half-life SPIN_HALF_LIFE).
    if (b.spin !== 0) {
      b.spin *= Math.pow(0.5, dt / SPIN_HALF_LIFE);
      if (Math.abs(b.spin) < 1e-3) b.spin = 0;
    }

    // Goal check.
    this.checkGoal();
  }

  private resolveWalls(): void {
    const b = this.ball;
    if (b.y - BALL_R < 0) {
      b.y = BALL_R;
      if (b.vy < 0) {
        b.vy = -b.vy;
        this.audio.play("wall");
      }
    } else if (b.y + BALL_R > FIELD_H) {
      b.y = FIELD_H - BALL_R;
      if (b.vy > 0) {
        b.vy = -b.vy;
        this.audio.play("wall");
      }
    }
  }

  private resolveObstacles(): void {
    const b = this.ball;
    for (const o of OBSTACLES) {
      const closestX = clamp(b.x, o.cx - OBST_HALF_W, o.cx + OBST_HALF_W);
      const closestY = clamp(b.y, o.cy - OBST_HALF_H, o.cy + OBST_HALF_H);
      const dx = b.x - closestX;
      const dy = b.y - closestY;
      const dist2 = dx * dx + dy * dy;
      if (dist2 >= BALL_R * BALL_R) continue;
      const dist = Math.sqrt(dist2) || 1e-6;
      let nx = dx / dist;
      let ny = dy / dist;
      // If the center is inside the rect, pick the axis of least penetration.
      if (dist2 < 1e-9) {
        const pxLeft = b.x - (o.cx - OBST_HALF_W);
        const pxRight = o.cx + OBST_HALF_W - b.x;
        const pyTop = b.y - (o.cy - OBST_HALF_H);
        const pyBot = o.cy + OBST_HALF_H - b.y;
        const minPen = Math.min(pxLeft, pxRight, pyTop, pyBot);
        if (minPen === pxLeft) {
          nx = -1;
          ny = 0;
        } else if (minPen === pxRight) {
          nx = 1;
          ny = 0;
        } else if (minPen === pyTop) {
          nx = 0;
          ny = -1;
        } else {
          nx = 0;
          ny = 1;
        }
      }
      // Reflect the velocity component along the normal.
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= 2 * vn * nx;
        b.vy -= 2 * vn * ny;
        this.audio.play("obstacle");
      }
      // Push the ball out of the obstacle so it no longer overlaps.
      const push = BALL_R - dist + 0.01;
      b.x += nx * push;
      b.y += ny * push;
    }
  }

  private resolvePaddles(): void {
    const b = this.ball;
    // Left paddle: hitting face at x = LEFT_PADDLE_HIT, defends the left goal.
    if (b.vx < 0) {
      const p = this.paddles.left;
      const face = LEFT_PADDLE_HIT;
      // Leading edge of the ball reaches the face, and the ball is not yet past
      // the paddle's outer face.
      if (
        b.x - BALL_R <= face &&
        b.x + BALL_R >= LEFT_PADDLE_X &&
        Math.abs(b.y - p.cy) <= PADDLE_HALF_H + BALL_R
      ) {
        this.bouncePaddle(p, face, +1);
        return;
      }
    }
    // Right paddle: hitting face at x = RIGHT_PADDLE_HIT, defends the right goal.
    if (b.vx > 0) {
      const p = this.paddles.right;
      const face = RIGHT_PADDLE_HIT;
      if (
        b.x + BALL_R >= face &&
        b.x - BALL_R <= RIGHT_PADDLE_X &&
        Math.abs(b.y - p.cy) <= PADDLE_HALF_H + BALL_R
      ) {
        this.bouncePaddle(p, face, -1);
        return;
      }
    }
  }

  private bouncePaddle(p: Paddle, face: number, dir: number): void {
    const b = this.ball;
    // Reflection angle from contact point.
    let offset = (b.y - p.cy) / PADDLE_HALF_H;
    offset = clamp(offset, -1, 1);
    const theta = offset * ((MAX_SPIN_THETA_DEG * Math.PI) / 180);
    // Speed.
    const speed = Math.min(Math.hypot(b.vx, b.vy) * SPEED_MULT, SPEED_CAP);
    b.vx = dir * speed * Math.cos(theta);
    b.vy = speed * Math.sin(theta);
    // Place the ball just outside the hitting face so it doesn't re-collide.
    b.x = dir > 0 ? face + BALL_R + 0.01 : face - BALL_R - 0.01;
    // Spin from paddle motion.
    b.spin = clamp(b.spin + p.vy * SPIN_GAIN, -SPIN_CAP, SPIN_CAP);
    this.audio.play("paddle");
  }

  private checkGoal(): void {
    const b = this.ball;
    if (b.x < 0) {
      // Player two (right) scores.
      this.scorePoint("right");
    } else if (b.x > FIELD_W) {
      // Player one (left) scores.
      this.scorePoint("left");
    }
  }

  private scorePoint(scorer: Side): void {
    if (scorer === "left") this.score.p1 += 1;
    else this.score.p2 += 1;
    this.audio.play("point");

    const win =
      (this.score.p1 >= WIN_SCORE || this.score.p2 >= WIN_SCORE) &&
      Math.abs(this.score.p1 - this.score.p2) >= WIN_MARGIN;
    if (win) {
      this.winner = this.score.p1 > this.score.p2 ? "left" : "right";
      this.screen = "matchover";
      this.matchOverIndex = 0;
      return;
    }
    // Re-serve toward the receiver (the player who was just scored on).
    this.serveDir = scorer === "left" ? "right" : "left";
    this.countdown = COUNTDOWN_TIME;
    this.ball = { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true };
    this.trail.length = 0;
    this.screen = "countdown";
  }

  // Launch the ball from center toward `serveDir` at SERVE_SPEED, within
  // +/-30deg of horizontal with a non-zero vertical component.
  private launchServe(): void {
    const b = this.ball;
    b.x = 640;
    b.y = 360;
    b.spin = 0;
    b.held = false;
    const minA = (5 * Math.PI) / 180;
    const maxA = (30 * Math.PI) / 180;
    let a = minA + this.rng.next() * (maxA - minA);
    if (this.rng.next() < 0.5) a = -a;
    const dir = this.serveDir === "left" ? -1 : 1;
    b.vx = dir * SERVE_SPEED * Math.cos(a);
    b.vy = SERVE_SPEED * Math.sin(a);
    this.trail.length = 0;
  }

  // ---- Trail -------------------------------------------------------------
  private recordTrail(): void {
    if (this.ball.held) return;
    this.trail.push({ x: this.ball.x, y: this.ball.y, t: this.simTime });
    const cutoff = this.simTime - TRAIL_WINDOW;
    while (this.trail.length > TRAIL_CAP || this.trail[0].t < cutoff) {
      this.trail.shift();
    }
  }

  // ---- Menu / one-shot actions ------------------------------------------
  // Called by the input layer (real keyboard or the injected API) on a fresh
  // key press. Returns true if the input was consumed as an action.
  handleAction(code: string): void {
    // Mute works on any screen.
    if (code === "KeyM") {
      this.muted = !this.muted;
      this.audio.setMuted(this.muted);
      return;
    }
    switch (this.screen) {
      case "title":
        this.menuNav(code, this.menuItems.length, (i) => {
          this.menuIndex = i;
          this.confirmTitle(i);
        });
        break;
      case "howto":
        if (code === "Escape" || code === "Enter" || code === "Space") {
          this.screen = "title";
        }
        break;
      case "countdown":
      case "playing":
        if (code === "Escape" || code === "KeyP") {
          this.pausedFrom = this.screen;
          this.screen = "paused";
          this.pauseIndex = 0;
        }
        break;
      case "paused":
        this.menuNav(code, this.pauseItems.length, (i) => {
          this.pauseIndex = i;
          this.confirmPause(i);
        });
        break;
      case "matchover":
        this.menuNav(code, this.matchOverItems.length, (i) => {
          this.matchOverIndex = i;
          this.confirmMatchOver(i);
        });
        break;
    }
  }

  private menuNav(
    code: string,
    count: number,
    onConfirm: (i: number) => void
  ): void {
    if (code === "ArrowUp" || code === "KeyW") {
      this.menuShift(-1, count);
    } else if (code === "ArrowDown" || code === "KeyS") {
      this.menuShift(1, count);
    } else if (code === "Enter" || code === "Space") {
      onConfirm(this.currentMenuIndex());
    } else if (code === "Escape") {
      this.goBack();
    }
  }

  private currentMenuIndex(): number {
    switch (this.screen) {
      case "title":
        return this.menuIndex;
      case "paused":
        return this.pauseIndex;
      case "matchover":
        return this.matchOverIndex;
    }
    return 0;
  }

  private menuShift(dir: number, count: number): void {
    const cur = this.currentMenuIndex();
    const next = (cur + dir + count) % count;
    switch (this.screen) {
      case "title":
        this.menuIndex = next;
        break;
      case "paused":
        this.pauseIndex = next;
        break;
      case "matchover":
        this.matchOverIndex = next;
        break;
    }
  }

  private goBack(): void {
    switch (this.screen) {
      case "title":
        break;
      case "howto":
        this.screen = "title";
        break;
      case "paused":
        this.screen = this.pausedFrom;
        break;
      case "matchover":
        this.screen = "title";
        this.menuIndex = 0;
        break;
    }
  }

  private confirmTitle(i: number): void {
    if (i === 0) this.enterMatch("solo");
    else if (i === 1) this.enterMatch("versus");
    else if (i === 2) this.screen = "howto";
  }

  private confirmPause(i: number): void {
    if (i === 0) {
      this.screen = this.pausedFrom;
    } else if (i === 1) {
      // Restart: re-enter the current mode as a fresh match.
      this.enterMatch(this.mode);
    } else if (i === 2) {
      this.screen = "title";
      this.menuIndex = 0;
      this.driverControl = false;
      this.aiControl = false;
      this.autoStep = true;
    }
  }

  private confirmMatchOver(i: number): void {
    if (i === 0) {
      this.enterMatch(this.mode);
    } else if (i === 1) {
      this.screen = "title";
      this.menuIndex = 0;
      this.driverControl = false;
      this.aiControl = false;
      this.autoStep = true;
    }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
