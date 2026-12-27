// Noise channel ($400C-$400F). src: https://www.nesdev.org/wiki/APU_Noise, docs/hardware/nes/apu.md §6
import type { ApuTiming } from '../../core/region';
import { type ChannelView, Envelope, LENGTHS, NEVER, type StateReader, type StateWriter } from './common';

export class Noise {
  readonly env = new Envelope();
  length = 0;
  enabled = false;
  /** The channel's current output (0-15), refreshed whenever one of its inputs changes. */
  output = 0;
  // src: https://www.nesdev.org/wiki/APU_Noise#Operation: "On power-up, the shift register is loaded with the value 1.
  // Reset does not affect shift register" (the power-up table's $0000 disagrees; an all-zero LFSR would never leave 0)
  private shift = 1;
  private mode = false;
  private period: number;
  private timer = 0;

  constructor(private readonly periods: ApuTiming['noisePeriods']) { this.period = periods[0]; }

  write(reg: number, v: number): void {
    switch (reg) {
      case 0: this.env.write(v); break;
      case 2: this.mode = (v & 0x80) !== 0; this.period = this.periods[v & 15]; break;
      case 3:
        if (this.enabled) this.length = LENGTHS[v >> 3];
        this.env.start = true;
        break;
    }
    this.refresh();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.length = 0;
    this.refresh();
  }

  /** Every CPU cycle. */
  clockTimer(): void {
    if (this.timer > 1) { this.timer--; return; } // a shift every `period` CPU cycles, as the DMC counts
    this.timer = this.period;
    const fb = (this.shift ^ (this.shift >> (this.mode ? 6 : 1))) & 1;
    this.shift = (this.shift >> 1) | (fb << 14);
    this.refresh();
  }

  /** CPU cycles until the output can change by itself; with the length at 0 the channel is silent whatever the LFSR does. */
  quiet(): number { return this.length === 0 ? NEVER : this.timer > 1 ? this.timer - 1 : 0; }

  /** Skips `n` cycles, running the LFSR for the shifts that fall in them. */
  advance(n: number): void {
    const first = this.timer > 1 ? this.timer : 1; // the cycle of the next shift
    if (n < first) { this.timer -= n; return; }
    const m = n - first;
    for (let i = 1 + Math.floor(m / this.period); i > 0; i--) {
      this.shift = (this.shift >> 1) | (((this.shift ^ (this.shift >> (this.mode ? 6 : 1))) & 1) << 14);
    }
    this.timer = this.period - (m % this.period);
  }

  clockQuarter(): void { this.env.clock(); this.refresh(); }
  clockHalf(): void { if (this.length > 0 && !this.env.loop) this.length--; this.refresh(); }

  private refresh(): void { this.output = (this.shift & 1) === 0 && this.length > 0 ? this.env.out() : 0; }

  /** The LFSR, for tests. */
  get lfsr(): number { return this.shift; }

  /** Power-on: the LFSR seeds to 1. Soft reset leaves it alone. */
  powerOn(): void { this.shift = 1; this.refresh(); }

  /** The shape is the next 32 LFSR outputs at the current volume (a copy of the register: nothing advances). */
  view(): ChannelView {
    const volume = this.env.out();
    const wave = new Float32Array(32);
    let sr = this.shift;
    for (let i = 0; i < 32; i++) {
      wave[i] = (sr & 1) === 0 ? volume / 15 : 0;
      sr = (sr >> 1) | (((sr ^ (sr >> (this.mode ? 6 : 1))) & 1) << 14);
    }
    return { name: 'noise', wave, state: { enabled: +this.enabled, length: this.length, period: this.period, mode: +this.mode, volume, lfsr: this.shift } };
  }

  save(w: StateWriter): void {
    this.env.save(w);
    w.i(this.length); w.b(this.enabled); w.i(this.shift); w.b(this.mode); w.i(this.period); w.i(this.timer);
  }

  load(r: StateReader): void {
    this.env.load(r);
    this.length = r.i(); this.enabled = r.b(); this.shift = r.i(); this.mode = r.b(); this.period = r.i(); this.timer = r.i();
    this.refresh();
  }
}
