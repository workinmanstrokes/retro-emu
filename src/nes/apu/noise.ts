// Noise channel ($400C-$400F). src: https://www.nesdev.org/wiki/APU_Noise, docs/hardware/nes/apu.md §6
import type { ApuTiming } from '../../core/region';
import { Envelope, LENGTHS, type StateReader, type StateWriter } from './common';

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
    if (this.timer === 0) {
      this.timer = this.period;
      const fb = (this.shift ^ (this.shift >> (this.mode ? 6 : 1))) & 1;
      this.shift = (this.shift >> 1) | (fb << 14);
      this.refresh();
    } else this.timer--;
  }

  clockQuarter(): void { this.env.clock(); this.refresh(); }
  clockHalf(): void { if (this.length > 0 && !this.env.loop) this.length--; this.refresh(); }

  private refresh(): void { this.output = (this.shift & 1) === 0 && this.length > 0 ? this.env.out() : 0; }

  /** Power-on: the LFSR seeds to 1. Soft reset leaves it alone. */
  powerOn(): void { this.shift = 1; this.refresh(); }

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
