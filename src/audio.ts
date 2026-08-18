// Web Audio synthesis for Carom. No audio files; short synthesized blips.
// Safe to construct before any user gesture; the AudioContext is created
// lazily on the first blip so the game never fails to load or run, and stays
// silent (muted) without ever starting audio.

type BlipKind = "paddle" | "wall" | "obstacle" | "point";

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;
  private started = false;

  // Lazily create the context. Browsers block autoplay until a user gesture,
  // so we only attempt to start audio when something asks for a blip.
  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  // Called from a user gesture so the context can resume if suspended.
  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume();
    }
    this.started = true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private blip(
    freq: number,
    duration: number,
    type: OscillatorType,
    gain: number,
    sweepTo?: number
  ): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    if (ctx.state === "suspended") {
      // Attempt to resume; if it fails the blip is simply dropped.
      void ctx.resume().catch(() => {});
    }
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (sweepTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(1, sweepTo),
        t0 + duration
      );
    }
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(gain, t0 + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(env);
    env.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  play(kind: BlipKind): void {
    if (this.muted) return;
    if (!this.started) return; // don't make a sound before any user gesture
    switch (kind) {
      case "paddle":
        this.blip(420, 0.09, "square", 0.22, 660);
        break;
      case "wall":
        this.blip(240, 0.06, "triangle", 0.14);
        break;
      case "obstacle":
        this.blip(330, 0.07, "triangle", 0.16, 260);
        break;
      case "point":
        this.blip(180, 0.22, "sawtooth", 0.2, 90);
        break;
    }
  }
}
