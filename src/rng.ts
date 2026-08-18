// Seeded, deterministic PRNG (mulberry32). All game randomness runs through one
// of these so a scenario reseeds and replays identically.

export class Rng {
  private state: number;

  constructor(seed: number) {
    // Normalize the seed into a uint32 and avoid the all-zero state, which
    // mulberry32 turns into a constant 0 stream.
    let s = seed >>> 0;
    if (s === 0) s = 0x9e3779b9;
    this.state = s;
  }

  // Advance the generator, returning a float in [0, 1).
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // A float in [-1, 1).
  nextSigned(): number {
    return this.next() * 2 - 1;
  }

  reseed(seed: number): void {
    let s = seed >>> 0;
    if (s === 0) s = 0x9e3779b9;
    this.state = s;
  }
}
