// Frame statistics measuring the phone pass bar (60 fps average, worst frame under 20 ms, no underruns over 2 min).
// "Frame time" is the gap between animation-frame timestamps, so a stall anywhere on the main thread shows; the
// emulator's own work is shown separately, per emulated frame (a legitimate 2-frame tick is not a slow frame).
// A session (since the game started) keeps running totals; a 5 s window of preallocated rings gives the recent view.
// Nothing here allocates per frame.
export interface StatsSnapshot {
  sessionSeconds: number; sessionFps: number; sessionWorstGapMs: number;
  windowFps: number; windowWorstGapMs: number;
  workPerFrameMs: number; workTickWorstMs: number;
  underrunsTotal: number; underrunsPerMin: number;
}

const WINDOW_MS = 5000;
const CAP = 2048; // 5 s at up to 400 ticks/s

export class Stats {
  private readonly t = new Float64Array(CAP);
  private readonly gap = new Float64Array(CAP);
  private readonly ms = new Float64Array(CAP);
  private readonly frames = new Uint8Array(CAP);
  private readonly under = new Float64Array(CAP);
  private head = 0; // next slot to write
  private count = 0;
  // session
  private prev = -1; // previous animation-frame timestamp, or -1 after a pause
  private first = -1; // timestamp of the session's first tick
  private last = 0;
  private sFrames = 0; // frames emulated after the first tick
  private sWorstGap = 0;
  private baseUnder = 0;
  private lastUnder = 0;

  /** A game started: forget everything and count underruns from `underruns` on. */
  begin(_now: number, underruns: number): void {
    this.head = this.count = 0;
    this.prev = this.first = -1;
    this.last = 0; this.sFrames = 0; this.sWorstGap = 0;
    this.baseUnder = this.lastUnder = underruns;
  }

  /** The loop was paused or the page hidden: the next tick's gap is not a frame time. */
  breakGap(): void { this.prev = -1; }

  /** One animation tick: its timestamp, the work time, frames emulated, running underrun total. */
  record(ts: number, ms: number, frames: number, underruns: number): void {
    const gap = this.prev >= 0 ? ts - this.prev : 0;
    this.prev = ts;
    if (this.first < 0) this.first = ts; else this.sFrames += frames;
    this.last = ts;
    this.lastUnder = underruns;
    if (gap > this.sWorstGap) this.sWorstGap = gap;
    const i = this.head;
    this.t[i] = ts; this.gap[i] = gap; this.ms[i] = ms; this.frames[i] = frames; this.under[i] = underruns;
    this.head = (i + 1) % CAP;
    if (this.count < CAP) this.count++;
  }

  snapshot(now: number): StatsSnapshot {
    const span0 = this.last - this.first;
    const snap: StatsSnapshot = {
      sessionSeconds: this.first >= 0 ? span0 / 1000 : 0,
      sessionFps: span0 > 0 ? (this.sFrames * 1000) / span0 : 0,
      sessionWorstGapMs: this.sWorstGap,
      windowFps: 0, windowWorstGapMs: 0, workPerFrameMs: 0, workTickWorstMs: 0,
      underrunsTotal: this.lastUnder - this.baseUnder,
      underrunsPerMin: 0,
    };
    let first = -1, last = -1, framesAfterFirst = 0, ranFrames = 0, work = 0;
    for (let k = 0; k < this.count; k++) {
      const i = (this.head - this.count + k + CAP) % CAP; // oldest to newest
      if (this.t[i] < now - WINDOW_MS) continue;
      if (first < 0) first = i; else framesAfterFirst += this.frames[i];
      last = i;
      if (this.gap[i] > snap.windowWorstGapMs) snap.windowWorstGapMs = this.gap[i];
      if (this.frames[i] > 0) {
        ranFrames += this.frames[i]; work += this.ms[i];
        if (this.ms[i] > snap.workTickWorstMs) snap.workTickWorstMs = this.ms[i];
      }
    }
    if (first < 0) return snap;
    const span = this.t[last] - this.t[first];
    snap.windowFps = span > 0 ? (framesAfterFirst * 1000) / span : 0;
    snap.workPerFrameMs = ranFrames ? work / ranFrames : 0;
    snap.underrunsPerMin = span > 0 ? ((this.under[last] - this.under[first]) * 60000) / span : 0;
    return snap;
  }

  static format(s: StatsSnapshot): string {
    const sec = Math.floor(s.sessionSeconds);
    return [
      `Run ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
      `Speed ${s.sessionFps.toFixed(1)} fps avg`,
      `Slowest frame ${s.sessionWorstGapMs.toFixed(1)} ms`,
      `Last 5 s ${Math.round(s.windowFps)} fps, slowest ${s.windowWorstGapMs.toFixed(1)} ms`,
      `Work ${s.workPerFrameMs.toFixed(1)} ms per frame (tick max ${s.workTickWorstMs.toFixed(1)})`,
      `Sound dropouts ${s.underrunsTotal} total, ${Math.round(s.underrunsPerMin)}/min now`,
    ].join('\n');
  }
}
