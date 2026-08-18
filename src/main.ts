// Carom — bootstrap. Owns the canvas, the resize/letterbox transform, the
// fixed-timestep loop, keyboard input, the debug-overlay toggle, and the
// `window.__carom` automation surface. The deterministic core (sim) is the
// only thing that advances game state; this file only steps it (either from
// the wall clock in auto-step mode, or from `__carom.step` in manual mode).

import { AudioEngine } from "./audio";
import { render } from "./render";
import {
  FIELD_H,
  FIELD_W,
  FIXED_DT,
  Mode,
  Side,
  Sim
} from "./sim";

const el = document.getElementById("game");
if (!(el instanceof HTMLCanvasElement)) throw new Error("canvas #game not found");
const canvas: HTMLCanvasElement = el;
const context = canvas.getContext("2d");
if (!context) throw new Error("2d context unavailable");
const ctx: CanvasRenderingContext2D = context;

const audio = new AudioEngine();
const sim = new Sim(audio, 0x9e3779b9);
let showDebug = false;

// ---- Resize / letterbox --------------------------------------------------
function resize(): void {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
}
window.addEventListener("resize", resize);
resize();

// Apply the transform that maps the 1280x720 logical field into the canvas,
// scaling uniformly and centering with letterboxing.
function applyTransform(): void {
  const cw = canvas.width;
  const ch = canvas.height;
  const scale = Math.min(cw / FIELD_W, ch / FIELD_H);
  const ox = (cw - FIELD_W * scale) / 2;
  const oy = (ch - FIELD_H * scale) / 2;
  ctx.setTransform(scale, 0, 0, scale, ox, oy);
}

// ---- Main loop -----------------------------------------------------------
let last = performance.now();
let acc = 0;

function frame(now: number): void {
  let dt = (now - last) / 1000;
  last = now;
  if (!isFinite(dt) || dt < 0) dt = 0;
  if (dt > 0.25) dt = 0.25; // avoid spiral of death after a stall

  if (sim.autoStep) {
    acc += dt;
    while (acc >= FIXED_DT) {
      sim.tick();
      acc -= FIXED_DT;
    }
  } else {
    // Manual stepping: don't accumulate wall clock. Keep the trail/pop stable.
    acc = 0;
  }

  applyTransform();
  // Letterbox the surrounding canvas with the background color, then draw the
  // field in logical space.
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0b0e14";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
  applyTransform();
  render(ctx, sim, { debug: showDebug });

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- Keyboard input -----------------------------------------------------
// Real keyboard presses feed the same path the injected API uses, so the
// automation surface exercises the real bindings. Movement keys are held-state
// (read each step); one-shot actions fire on a fresh press (edges only).

window.addEventListener("keydown", (e) => {
  // Prevent the page from scrolling for game keys.
  if (
    [
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Space",
      "Enter"
    ].includes(e.code)
  ) {
    e.preventDefault();
  }
  audio.unlock();
  handleKeyDown(e.code);
});

window.addEventListener("keyup", (e) => {
  handleKeyUp(e.code);
});

window.addEventListener("blur", () => {
  sim.heldKeys.clear();
});

function handleKeyDown(code: string): void {
  // Debug overlay toggle.
  if (code === "Backquote") {
    showDebug = !showDebug;
    return;
  }
  const fresh = !sim.heldKeys.has(code);
  sim.heldKeys.add(code);
  if (fresh) {
    sim.handleAction(code);
  }
}

function handleKeyUp(code: string): void {
  sim.heldKeys.delete(code);
}

// ---- window.__carom automation surface ----------------------------------
interface CaromApi {
  version: 1;
  reset(options?: { seed?: number }): void;
  step(ticks: number): void;
  setAutoStep(enabled: boolean): void;
  snapshot(): ReturnType<Sim["snapshot"]>;
  startMatch(mode: Mode): void;
  serve(): void;
  setScore(p1: number, p2: number): void;
  setPaddle(side: Side, state: { cy?: number; vy?: number }): void;
  setBall(index: number, state: {
    x?: number;
    y?: number;
    vx?: number;
    vy?: number;
    spin?: number;
  }): void;
  setAiControl(enabled: boolean): void;
  keyDown(code: string): void;
  keyUp(code: string): void;
  press(code: string): void;
}

const api: CaromApi = {
  version: 1,
  reset(options) {
    sim.reset(options);
  },
  step(ticks) {
    sim.step(ticks);
  },
  setAutoStep(enabled) {
    sim.setAutoStep(enabled);
  },
  snapshot() {
    return sim.snapshot();
  },
  startMatch(mode) {
    sim.startMatch(mode);
  },
  serve() {
    sim.serve();
  },
  setScore(p1, p2) {
    sim.setScore(p1, p2);
  },
  setPaddle(side, state) {
    sim.setPaddle(side, state);
  },
  setBall(index, state) {
    sim.setBall(index, state);
  },
  setAiControl(enabled) {
    sim.setAiControl(enabled);
  },
  keyDown(code) {
    handleKeyDown(code);
  },
  keyUp(code) {
    handleKeyUp(code);
  },
  press(code) {
    handleKeyDown(code);
    handleKeyUp(code);
  }
};

(window as unknown as { __carom: CaromApi }).__carom = api;