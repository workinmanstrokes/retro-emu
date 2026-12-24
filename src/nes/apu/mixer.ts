// Mixer and output stage: the NESdev non-linear lookup tables, a box-filter resampler to the output rate and
// the console's analogue filter chain. Everything here is precomputed or allocation-free.
// src: https://www.nesdev.org/wiki/APU_Mixer (lookup tables), docs/hardware/nes/apu.md §8

// pulse_out = 95.52 / (8128 / n + 100), n = pulse1 + pulse2 (0..30)
export const PULSE_TABLE = new Float32Array(31);
// tnd_out = 163.67 / (24329 / n + 100), n = 3 * triangle + 2 * noise + dmc (0..202)
export const TND_TABLE = new Float32Array(203);
for (let n = 1; n < PULSE_TABLE.length; n++) PULSE_TABLE[n] = 95.52 / (8128 / n + 100);
for (let n = 1; n < TND_TABLE.length; n++) TND_TABLE[n] = 163.67 / (24329 / n + 100);

// Filter chain: 90 Hz high-pass, 440 Hz high-pass, 14 kHz low-pass, all first order. The task brief specifies
// this chain; src for the 90 Hz and 14 kHz stages: https://www.nesdev.org/wiki/APU_Mixer (intro). The 440 Hz
// stage comes from the older wiki text; the current APU_Mixer page no longer lists it (docs/hardware/nes/apu.md
// §8 notes this), so it is kept here because the brief requires it.
export const HP1_HZ = 90;
export const HP2_HZ = 440;
export const LP_HZ = 14000;

const TWO_PI = 2 * Math.PI;

/** Averages the per-CPU-cycle mixer level into output samples (area sampling, which keeps the 1.79 MHz square
 * edges from aliasing), filters them and queues them in a ring that `drain` empties. */
export class Resampler {
  private cyclesPerSample = 0; // 0 = no sample rate set: nothing is produced
  private frac = 0; // fractional CPU cycles carried into the next output sample
  private limit = 0; // CPU cycles in the sample being accumulated
  private sum = 0;
  private n = 0;
  private readonly ring = new Float32Array(16384);
  private head = 0;
  private count = 0;
  private hpA1 = 0; private hpA2 = 0; private lpA = 0;
  private hpX1 = 0; private hpY1 = 0; private hpX2 = 0; private hpY2 = 0; private lpY = 0;

  constructor(private readonly cpuHz: number) {}

  setSampleRate(hz: number): void {
    this.sum = this.n = this.frac = 0;
    this.head = this.count = 0;
    if (!(hz > 0)) { this.cyclesPerSample = 0; return; }
    this.cyclesPerSample = this.cpuHz / hz;
    this.limit = Math.floor(this.cyclesPerSample);
    this.frac = this.cyclesPerSample - this.limit;
    const dt = 1 / hz;
    const hp = (f: number): number => { const rc = 1 / (TWO_PI * f); return rc / (rc + dt); };
    this.hpA1 = hp(HP1_HZ);
    this.hpA2 = hp(HP2_HZ);
    const rcLp = 1 / (TWO_PI * LP_HZ);
    this.lpA = dt / (rcLp + dt);
    this.hpX1 = this.hpY1 = this.hpX2 = this.hpY2 = this.lpY = 0;
  }

  /** `cycles` CPU cycles at the same mixed `level`. */
  pushRun(level: number, cycles: number): void {
    if (this.cyclesPerSample === 0) return;
    while (cycles > 0) {
      const room = this.limit - this.n; // cycles the sample being accumulated still wants
      if (cycles < room) { this.sum += level * cycles; this.n += cycles; return; }
      this.sum += level * room;
      this.n += room;
      cycles -= room;
      this.emit();
    }
  }

  private emit(): void {
    const x = this.sum / this.n;
    this.sum = 0; this.n = 0;
    this.frac += this.cyclesPerSample; // whole cycles go to the next sample, the remainder carries
    this.limit = Math.floor(this.frac);
    this.frac -= this.limit;
    // y[i] = a * (y[i-1] + x[i] - x[i-1])
    const y1 = this.hpA1 * (this.hpY1 + x - this.hpX1);
    this.hpX1 = x; this.hpY1 = y1;
    const y2 = this.hpA2 * (this.hpY2 + y1 - this.hpX2);
    this.hpX2 = y1; this.hpY2 = y2;
    this.lpY += this.lpA * (y2 - this.lpY);
    const tail = (this.head + this.count) & 16383;
    this.ring[tail] = this.lpY;
    if (this.count < 16384) this.count++;
    else this.head = (this.head + 1) & 16383; // the shell fell behind: drop the oldest
  }

  /** Copies up to `out.length` queued samples; returns how many. */
  drain(out: Float32Array): number {
    const n = Math.min(out.length, this.count);
    for (let i = 0; i < n; i++) out[i] = this.ring[(this.head + i) & 16383];
    this.head = (this.head + n) & 16383;
    this.count -= n;
    return n;
  }
}
