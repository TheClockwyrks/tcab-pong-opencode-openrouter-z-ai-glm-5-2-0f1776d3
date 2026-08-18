// Capture the proof-of-implementation artifacts (specs/proof.md) from the
// built game, using the project-local Playwright. Run against a static server
// serving dist/ (e.g. `vite preview`). The __carom API fast-forwards the
// setup; the captures show the game's real systems.
//
//   node scripts/capture-proof.mjs [base-url]
//
// Produces proof/title.png, proof/gameplay.png, proof/game-over.png, and
// proof/rally.webm.

import { chromium } from "playwright";
import { promises as fs } from "node:fs";
import path from "node:path";

const BASE = process.argv[2] || "http://localhost:4173/";
const PROOF = path.resolve("proof");

async function ensureDir(p) {
  await fs.mkdir(p, { recursive: true });
}

async function drivePointForLeft(page) {
  // Park the right paddle high so the ball (low) sails past to the right goal.
  await page.evaluate(() => {
    window.__carom.setPaddle("right", { cy: 120, vy: 0 });
    window.__carom.setBall(0, { x: 1100, y: 600, vx: 820, vy: 0, spin: 0 });
  });
  for (let i = 0; i < 80; i++) {
    const s = await page.evaluate(() => window.__carom.snapshot());
    if (s.screen !== "playing") return s;
    await page.evaluate(() => window.__carom.step(1));
  }
  return page.evaluate(() => window.__carom.snapshot());
}

async function main() {
  await ensureDir(PROOF);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });

  // --- Title screenshot -------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(PROOF, "title.png") });
    console.log("title.png captured; errors:", errors.length ? errors : "none");
    await ctx.close();
  }

  // --- Gameplay screenshot (posed mid-rally with curving trail) ---------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      window.__carom.reset({ seed: 7 });
      window.__carom.startMatch("solo");
      window.__carom.serve();
      window.__carom.setAiControl(true);
      window.__carom.setPaddle("left", { cy: 280, vy: 220 });
      window.__carom.setBall(0, { x: 360, y: 240, vx: 540, vy: 80, spin: 420 });
      window.__carom.step(14);
    });
    await page.waitForTimeout(60);
    const snap = await page.evaluate(() => window.__carom.snapshot());
    console.log("gameplay screen:", snap.screen, "ball:", JSON.stringify(snap.ball));
    await page.screenshot({ path: path.join(PROOF, "gameplay.png") });
    console.log("gameplay.png captured; errors:", errors.length ? errors : "none");
    await ctx.close();
  }

  // --- Game-over screenshot (driven to a real 12-10 finish) -------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      window.__carom.reset({ seed: 3 });
      window.__carom.startMatch("versus");
      window.__carom.setScore(10, 10);
      window.__carom.serve();
    });
    let snap = await drivePointForLeft(page); // 11-10
    console.log("after point 1:", snap.screen, snap.score.p1, snap.score.p2);
    await page.evaluate(() => window.__carom.serve());
    snap = await drivePointForLeft(page); // 12-10 -> matchover
    console.log("after point 2:", snap.screen, snap.score.p1, snap.score.p2, snap.winner);
    await page.waitForTimeout(60);
    await page.screenshot({ path: path.join(PROOF, "game-over.png") });
    console.log("game-over.png captured; errors:", errors.length ? errors : "none");
    await ctx.close();
  }

  // --- Rally clip --------------------------------------------------------
  {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: PROOF, size: { width: 1280, height: 720 } }
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForTimeout(150);
    const video = page.video();
    // Pose a Solo match with the AI on the right paddle and a tracker driving
    // the left paddle toward the ball, in real time. Both run the game's real
    // systems: the AI's limited-speed tracking, the spin + acceleration physics,
    // and the trail.
    await page.evaluate(() => {
      window.__carom.reset({ seed: 42 });
      window.__carom.startMatch("solo");
      window.__carom.serve();
      window.__carom.setAiControl(true);
      window.__carom.setAutoStep(true);
      window.__tracker = setInterval(() => {
        const s = window.__carom.snapshot();
        if (s.screen === "playing" && !s.ball.held) {
          const target = Math.max(55, Math.min(665, s.ball.y));
          const d = target - s.paddles.left.cy;
          let vy = 0;
          if (d > 18) vy = 720;
          else if (d < -18) vy = -720;
          window.__carom.setPaddle("left", { vy });
        } else {
          window.__carom.setPaddle("left", { vy: 0 });
        }
      }, 16);
    });
    await page.waitForTimeout(6200);
    const snap = await page.evaluate(() => {
      clearInterval(window.__tracker);
      return window.__carom.snapshot();
    });
    console.log("rally clip end screen:", snap.screen, "score:", snap.score.p1, snap.score.p2, "errors:", errors.length ? errors : "none");
    await page.close();
    const tmpPath = await video.path();
    await ctx.close();
    const dest = path.join(PROOF, "rally.webm");
    await fs.copyFile(tmpPath, dest);
    try {
      await fs.unlink(tmpPath);
    } catch {
      /* ignore */
    }
    console.log("rally.webm saved to", dest);
  }

  await browser.close();
  const files = await fs.readdir(PROOF);
  console.log("proof/ contents:", files);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
