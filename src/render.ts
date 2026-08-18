// Carom — Canvas 2D renderer. Draws in the logical 1280x720 space; the main
// loop sets up a transform that scales the play area to fit the window with
// letterboxing. The renderer only reads from the sim; it never advances it.

import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  OBSTACLES,
  OBST_HALF_H,
  OBST_HALF_W,
  PADDLE_H,
  PADDLE_HALF_H,
  PADDLE_W,
  RIGHT_PADDLE_HIT,
  LEFT_PADDLE_HIT,
  Sim,
  TRAIL_WINDOW
} from "./sim";

export const PALETTE = {
  bg: "#0b0e14",
  p1: "#3ae7c4",
  p2: "#ff5c8a",
  ball: "#f2f5f7",
  obstacle: "#ffb454",
  net: "#243044",
  primary: "#e6edf3",
  secondary: "#8a94a6"
};

const MONO =
  'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';

export interface RenderOpts {
  debug: boolean;
}

function withGlow(
  ctx: CanvasRenderingContext2D,
  color: string,
  blur: number,
  fn: () => void
): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  fn();
  ctx.restore();
}

export function render(
  ctx: CanvasRenderingContext2D,
  sim: Sim,
  opts: RenderOpts
): void {
  // Background.
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, FIELD_W, FIELD_H);

  const dimField = sim.screen === "title" || sim.screen === "howto";

  drawField(ctx, sim, dimField);
  if (isInMatch(sim)) drawHud(ctx, sim);
  drawScreen(ctx, sim);
  if (opts.debug) drawDebug(ctx, sim);
}

function isInMatch(sim: Sim): boolean {
  return (
    sim.screen === "countdown" ||
    sim.screen === "playing" ||
    sim.screen === "paused" ||
    sim.screen === "matchover"
  );
}

function drawField(ctx: CanvasRenderingContext2D, sim: Sim, dim: boolean): void {
  ctx.save();
  if (dim) ctx.globalAlpha = 0.35;

  // Center net (dashed vertical at x = 640).
  ctx.strokeStyle = PALETTE.net;
  ctx.lineWidth = 4;
  ctx.setLineDash([10, 16]);
  ctx.beginPath();
  ctx.moveTo(640, 8);
  ctx.lineTo(640, FIELD_H - 8);
  ctx.stroke();
  ctx.setLineDash([]);

  // Obstacles (rounded bars with neon glow).
  for (const o of OBSTACLES) {
    withGlow(ctx, PALETTE.obstacle, 18, () => {
      ctx.fillStyle = PALETTE.obstacle;
      roundRect(
        ctx,
        o.cx - OBST_HALF_W,
        o.cy - OBST_HALF_H,
        OBST_HALF_W * 2,
        OBST_HALF_H * 2,
        8
      );
      ctx.fill();
    });
    // Inner highlight.
    ctx.fillStyle = "rgba(255,255,255,0.15)";
    roundRect(
      ctx,
      o.cx - OBST_HALF_W + 2,
      o.cy - OBST_HALF_H + 3,
      OBST_HALF_W * 2 - 4,
      6,
      3
    );
    ctx.fill();
  }

  // Paddles.
  drawPaddle(ctx, sim.paddles.left.cy, LEFT_PADDLE_HIT, PALETTE.p1, true);
  drawPaddle(ctx, sim.paddles.right.cy, RIGHT_PADDLE_HIT, PALETTE.p2, false);

  // Ball + trail.
  drawTrail(ctx, sim);
  drawBall(ctx, sim);

  ctx.restore();
}

function drawPaddle(
  ctx: CanvasRenderingContext2D,
  cy: number,
  faceX: number,
  color: string,
  left: boolean
): void {
  const x = left ? faceX - PADDLE_W : faceX;
  withGlow(ctx, color, 22, () => {
    ctx.fillStyle = color;
    roundRect(ctx, x, cy - PADDLE_HALF_H, PADDLE_W, PADDLE_H, 7);
    ctx.fill();
  });
  // Glossy inner highlight.
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  roundRect(ctx, x + 2, cy - PADDLE_HALF_H + 3, PADDLE_W - 4, 8, 4);
  ctx.fill();
}

function drawBall(ctx: CanvasRenderingContext2D, sim: Sim): void {
  const b = sim.ball;
  withGlow(ctx, PALETTE.ball, 24, () => {
    ctx.fillStyle = PALETTE.ball;
    ctx.beginPath();
    ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
    ctx.fill();
  });
  // Tiny highlight.
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.arc(b.x - 3, b.y - 3, 3, 0, Math.PI * 2);
  ctx.fill();
}

function drawTrail(ctx: CanvasRenderingContext2D, sim: Sim): void {
  const t = sim.trail;
  if (t.length < 2) return;
  // Trim by time window (samples older than TRAIL_WINDOW are already dropped by
  // the sim, but be defensive).
  const now = sim.simTime;
  let start = 0;
  while (start < t.length - 1 && now - t[start].t > TRAIL_WINDOW) start++;
  const n = t.length - start;
  if (n < 2) return;

  // Per-sample perpendicular direction and tapered half-width, so the ribbon is
  // a smooth, continuous comet: widest near the ball, narrowing to nothing at
  // its oldest end.
  const perps: { x: number; y: number }[] = [];
  for (let i = start; i < t.length; i++) {
    const a = t[i === 0 ? 0 : i - 1];
    const b = t[i < t.length - 1 ? i + 1 : i];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    // Perpendicular (rotated +90deg): (-dy, dx).
    perps.push({ x: -dy, y: dx });
  }
  const halfMax = BALL_R * 1.25;
  const widthAt = (j: number) => {
    const frac = j / (n - 1); // 0 oldest .. 1 newest
    return halfMax * frac * frac;
  };

  ctx.save();
  ctx.shadowColor = PALETTE.ball;
  ctx.shadowBlur = 8;
  for (let i = 0; i < n - 1; i++) {
    const p0 = t[start + i];
    const p1 = t[start + i + 1];
    const pr0 = perps[i];
    const pr1 = perps[i + 1];
    const w0 = widthAt(i);
    const w1 = widthAt(i + 1);
    const f0 = i / (n - 1);
    const f1 = (i + 1) / (n - 1);
    const a0 = 0.05 + 0.62 * f0 * f0;
    const a1 = 0.05 + 0.62 * f1 * f1;
    // A quad with a gradient between the two sample alphas, so the ribbon fades
    // smoothly toward its tail while staying continuous across segments.
    const grad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    grad.addColorStop(0, hexAlpha(PALETTE.ball, a0));
    grad.addColorStop(1, hexAlpha(PALETTE.ball, a1));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(p0.x + pr0.x * w0, p0.y + pr0.y * w0);
    ctx.lineTo(p1.x + pr1.x * w1, p1.y + pr1.y * w1);
    ctx.lineTo(p1.x - pr1.x * w1, p1.y - pr1.y * w1);
    ctx.lineTo(p0.x - pr0.x * w0, p0.y - pr0.y * w0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawHud(ctx: CanvasRenderingContext2D, sim: Sim): void {
  // Scores: large monospace digits, p1 centered near x=520, p2 near x=760.
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `700 76px ${MONO}`;
  ctx.fillStyle = PALETTE.primary;
  ctx.shadowColor = PALETTE.primary;
  ctx.shadowBlur = 14;
  ctx.fillText(String(sim.score.p1), 520, 40);
  ctx.fillStyle = PALETTE.primary;
  ctx.fillText(String(sim.score.p2), 760, 40);
  ctx.shadowBlur = 0;

  // Mode label (top-left).
  ctx.textAlign = "left";
  ctx.font = `600 20px ${MONO}`;
  ctx.fillStyle = PALETTE.secondary;
  ctx.fillText(sim.mode === "solo" ? "SOLO" : "VERSUS", 32, 32);
  ctx.restore();
}

function drawScreen(ctx: CanvasRenderingContext2D, sim: Sim): void {
  switch (sim.screen) {
    case "title":
      drawTitle(ctx, sim);
      break;
    case "howto":
      drawHowto(ctx, sim);
      break;
    case "countdown":
      drawCountdown(ctx, sim);
      break;
    case "paused":
      drawPaused(ctx, sim);
      break;
    case "matchover":
      drawMatchOver(ctx, sim);
      break;
  }
}

function drawTitle(ctx: CanvasRenderingContext2D, sim: Sim): void {
  ctx.save();
  // Title.
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `800 132px ${MONO}`;
  ctx.fillStyle = PALETTE.primary;
  ctx.shadowColor = PALETTE.p1;
  ctx.shadowBlur = 30;
  ctx.fillText("CAROM", 640, 130);
  // Tagline.
  ctx.shadowBlur = 10;
  ctx.shadowColor = PALETTE.p2;
  ctx.font = `600 26px ${MONO}`;
  ctx.fillStyle = PALETTE.secondary;
  ctx.fillText("NEON PADDLE DUEL", 640, 286);

  // Menu.
  ctx.shadowBlur = 0;
  const items = sim.menuItems;
  const baseY = 380;
  for (let i = 0; i < items.length; i++) {
    const y = baseY + i * 64;
    const selected = i === sim.menuIndex;
    ctx.font = `700 38px ${MONO}`;
    if (selected) {
      ctx.fillStyle = PALETTE.p1;
      ctx.shadowColor = PALETTE.p1;
      ctx.shadowBlur = 18;
      ctx.fillText("> " + items[i], 640, y);
    } else {
      ctx.fillStyle = PALETTE.secondary;
      ctx.shadowBlur = 0;
      ctx.fillText(items[i], 640, y);
    }
  }

  // Footer hint.
  ctx.shadowBlur = 0;
  ctx.font = `500 18px ${MONO}`;
  ctx.fillStyle = PALETTE.secondary;
  ctx.fillText("UP / DOWN  SELECT    ENTER / SPACE  START    M  MUTE", 640, 640);
  ctx.restore();
}

function drawHowto(ctx: CanvasRenderingContext2D, sim: Sim): void {
  ctx.save();
  panel(ctx, 200, 90, FIELD_W - 400, FIELD_H - 180);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `800 56px ${MONO}`;
  ctx.fillStyle = PALETTE.primary;
  ctx.shadowColor = PALETTE.p1;
  ctx.shadowBlur = 20;
  ctx.fillText("HOW TO PLAY", 640, 120);
  ctx.shadowBlur = 0;

  const lines: [string, string][] = [
    ["SOLO", "W / S  or  UP / DOWN  move your left paddle"],
    ["VERSUS", "P1: W / S     P2: UP / DOWN"],
    ["PAUSE", "ESC or P        MUTE  M"],
    ["SPIN", "Swipe the paddle as you strike to curve the ball."],
    ["BANK", "Ricochet off the two orange obstacles to find an angle."],
    ["WIN", "First to 11, lead by 2."]
  ];
  ctx.textAlign = "left";
  let y = 220;
  for (const [k, v] of lines) {
    ctx.font = `700 26px ${MONO}`;
    ctx.fillStyle = PALETTE.p1;
    ctx.fillText(k, 260, y);
    ctx.font = `500 22px ${MONO}`;
    ctx.fillStyle = PALETTE.primary;
    ctx.fillText(v, 460, y + 3);
    y += 56;
  }

  ctx.textAlign = "center";
  ctx.font = `600 20px ${MONO}`;
  ctx.fillStyle = PALETTE.secondary;
  ctx.fillText("ESC  BACK", 640, FIELD_H - 110);
  ctx.restore();
}

function drawCountdown(ctx: CanvasRenderingContext2D, sim: Sim): void {
  const remaining = Math.max(0, sim.countdown);
  const n = Math.ceil(remaining);
  const frac = remaining - Math.floor(remaining); // 0..1 within current second
  const scale = 1 + (1 - frac) * 0.4;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(120 * scale)}px ${MONO}`;
  ctx.fillStyle = PALETTE.primary;
  ctx.shadowColor = PALETTE.p1;
  ctx.shadowBlur = 26;
  ctx.globalAlpha = 0.55 + 0.45 * frac;
  ctx.fillText(String(n || 1), 640, 250);
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 10;
  ctx.font = `600 24px ${MONO}`;
  ctx.fillStyle = PALETTE.secondary;
  ctx.fillText("GET READY", 640, 320);
  ctx.restore();
}

function drawPaused(ctx: CanvasRenderingContext2D, sim: Sim): void {
  dimOverlay(ctx);
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `800 84px ${MONO}`;
  ctx.fillStyle = PALETTE.primary;
  ctx.shadowColor = PALETTE.p1;
  ctx.shadowBlur = 24;
  ctx.fillText("PAUSED", 640, 200);
  ctx.shadowBlur = 0;
  const items = sim.pauseItems;
  const baseY = 330;
  for (let i = 0; i < items.length; i++) {
    const y = baseY + i * 64;
    const selected = i === sim.pauseIndex;
    ctx.font = `700 34px ${MONO}`;
    if (selected) {
      ctx.fillStyle = PALETTE.p1;
      ctx.shadowColor = PALETTE.p1;
      ctx.shadowBlur = 16;
      ctx.fillText("> " + items[i], 640, y);
    } else {
      ctx.fillStyle = PALETTE.secondary;
      ctx.shadowBlur = 0;
      ctx.fillText(items[i], 640, y);
    }
  }
  ctx.restore();
}

function drawMatchOver(ctx: CanvasRenderingContext2D, sim: Sim): void {
  dimOverlay(ctx);
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const winnerColor = sim.winner === "left" ? PALETTE.p1 : PALETTE.p2;
  let title: string;
  if (sim.mode === "solo") {
    title = sim.winner === "left" ? "YOU WIN" : "AI WINS";
  } else {
    title = sim.winner === "left" ? "PLAYER 1 WINS" : "PLAYER 2 WINS";
  }
  ctx.font = `800 92px ${MONO}`;
  ctx.fillStyle = winnerColor;
  ctx.shadowColor = winnerColor;
  ctx.shadowBlur = 28;
  ctx.fillText(title, 640, 170);

  ctx.shadowBlur = 0;
  ctx.font = `700 64px ${MONO}`;
  ctx.fillStyle = PALETTE.primary;
  ctx.fillText(`${sim.score.p1}  -  ${sim.score.p2}`, 640, 290);

  const items = sim.matchOverItems;
  const baseY = 430;
  for (let i = 0; i < items.length; i++) {
    const y = baseY + i * 64;
    const selected = i === sim.matchOverIndex;
    ctx.font = `700 34px ${MONO}`;
    if (selected) {
      ctx.fillStyle = PALETTE.p1;
      ctx.shadowColor = PALETTE.p1;
      ctx.shadowBlur = 16;
      ctx.fillText("> " + items[i], 640, y);
    } else {
      ctx.fillStyle = PALETTE.secondary;
      ctx.shadowBlur = 0;
      ctx.fillText(items[i], 640, y);
    }
  }
  ctx.restore();
}

function drawDebug(ctx: CanvasRenderingContext2D, sim: Sim): void {
  ctx.save();
  const x = 24;
  let y = FIELD_H - 24;
  const lineH = 18;
  ctx.font = `500 14px ${MONO}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  const rows: string[] = [];
  const b = sim.ball;
  const sp = Math.hypot(b.vx, b.vy);
  rows.push(
    `screen=${sim.screen} mode=${sim.mode} simTime=${sim.simTime.toFixed(3)}`
  );
  rows.push(
    `score ${sim.score.p1}-${sim.score.p2} winner=${sim.winner ?? "-"} muted=${sim.muted}`
  );
  rows.push(
    `ball x=${b.x.toFixed(1)} y=${b.y.toFixed(1)} vx=${b.vx.toFixed(1)} vy=${b.vy.toFixed(1)} sp=${sp.toFixed(1)} spin=${b.spin.toFixed(1)} held=${b.held}`
  );
  rows.push(
    `paddle L cy=${sim.paddles.left.cy.toFixed(1)} vy=${sim.paddles.left.vy.toFixed(1)}`
  );
  rows.push(
    `paddle R cy=${sim.paddles.right.cy.toFixed(1)} vy=${sim.paddles.right.vy.toFixed(1)}`
  );
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(
    x - 6,
    y - rows.length * lineH - 2,
    620,
    rows.length * lineH + 8
  );
  ctx.fillStyle = PALETTE.primary;
  for (const r of rows) {
    ctx.fillText(r, x, y);
    y -= lineH;
  }
  ctx.restore();
}

// ---- Helpers -------------------------------------------------------------
function dimOverlay(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.fillStyle = "rgba(5,7,12,0.62)";
  ctx.fillRect(0, 0, FIELD_W, FIELD_H);
  ctx.restore();
}

function panel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.fillStyle = "rgba(15,20,28,0.82)";
  ctx.strokeStyle = PALETTE.net;
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 16);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hexAlpha(hex: string, alpha: number): string {
  // hex like "#rrggbb"
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
