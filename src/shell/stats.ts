// Frame statistics over a sliding 5 s window, kept in preallocated ring arrays (no allocation per frame).
export interface StatsSnapshot { fps: number; avgMs: number; worstMs: number; underrunsPerMin: number }

const WINDOW_MS = 5000;
const CAP = 2048; // 5 s at up to 400 ticks/s

export class Stats {
  private readonly t = new Float64Array(CAP);
  private readonly ms = new Float64Array(CAP);
  private readonly frames = new Uint8Array(CAP);
  private readonly under = new Float64Array(CAP);
  private head = 0; // next slot to write
  private count = 0;

  /** One animation tick: when it happened, how long the work took, frames emulated, running underrun total. */
  record(now: number, ms: number, frames: number, underruns: number): void {
    const i = this.head;
    this.t[i] = now; this.ms[i] = ms; this.frames[i] = frames; this.under[i] = underruns;
    this.head = (i + 1) % CAP;
    if (this.count < CAP) this.count++;
  }

  snapshot(now: number): StatsSnapshot {
    let first = -1, last = -1, ran = 0, sum = 0, worst = 0, framesAfterFirst = 0;
    for (let k = 0; k < this.count; k++) {
      const i = (this.head - this.count + k + CAP) % CAP; // oldest to newest
      if (this.t[i] < now - WINDOW_MS) continue;
      if (first < 0) first = i;
      else framesAfterFirst += this.frames[i];
      last = i;
      if (this.frames[i] > 0) { ran++; sum += this.ms[i]; if (this.ms[i] > worst) worst = this.ms[i]; }
    }
    if (first < 0) return { fps: 0, avgMs: 0, worstMs: 0, underrunsPerMin: 0 };
    const span = this.t[last] - this.t[first];
    return {
      fps: span > 0 ? (framesAfterFirst * 1000) / span : 0,
      avgMs: ran ? sum / ran : 0,
      worstMs: worst,
      underrunsPerMin: span > 0 ? ((this.under[last] - this.under[first]) * 60000) / span : 0,
    };
  }

  static format(s: StatsSnapshot): string {
    return `${Math.round(s.fps)} fps  avg ${s.avgMs.toFixed(1)} ms  worst ${s.worstMs.toFixed(1)} ms  underruns ${Math.round(s.underrunsPerMin)}/min`;
  }
}
