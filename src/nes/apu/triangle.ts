// Triangle channel ($4008-$400B). src: https://www.nesdev.org/wiki/APU_Triangle, docs/hardware/nes/apu.md §5
import { type ChannelView, LENGTHS, NEVER, type StateReader, type StateWriter } from './common';

// 32-step sequence 15..0, 0..15 (4-bit output)
const SEQ = new Uint8Array(32);
for (let i = 0; i < 16; i++) { SEQ[i] = 15 - i; SEQ[16 + i] = i; }

export class Triangle {
  length = 0;
  enabled = false;
  /** Holds its last value while halted (0-15). */
  output = SEQ[0];
  private control = false; // $4008 bit 7: length halt and linear-counter control
  private linearReload = 0;
  private linear = 0;
  private reload = false;
  private period = 0;
  private timer = 0;
  private seq = 0;

  write(reg: number, v: number): void {
    switch (reg) {
      case 0: this.control = (v & 0x80) !== 0; this.linearReload = v & 0x7f; break;
      case 2: this.period = (this.period & 0x700) | v; break;
      case 3:
        this.period = (this.period & 0xff) | ((v & 7) << 8);
        if (this.enabled) this.length = LENGTHS[v >> 3];
        this.reload = true;
        break;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.length = 0;
  }

  /** Every CPU cycle: the triangle's timer is not halved. */
  clockTimer(): void {
    if (this.timer === 0) {
      this.timer = this.period;
      if (this.length > 0 && this.linear > 0) { this.seq = (this.seq + 1) & 31; this.output = SEQ[this.seq]; }
    } else this.timer--;
  }

  /** CPU cycles until the output can change by itself; while the sequencer is stopped it never does. */
  quiet(): number { return this.length > 0 && this.linear > 0 ? this.timer : NEVER; }

  /** Skips `n` cycles. The sequencer only moves in the cycles `quiet()` excludes, so just the timer is kept. */
  advance(n: number): void {
    if (n <= this.timer) { this.timer -= n; return; }
    this.timer = this.period - ((n - this.timer - 1) % (this.period + 1));
  }

  clockQuarter(): void {
    if (this.reload) this.linear = this.linearReload;
    else if (this.linear > 0) this.linear--;
    if (!this.control) this.reload = false;
  }

  clockHalf(): void { if (this.length > 0 && !this.control) this.length--; }


  /** src: https://www.nesdev.org/wiki/APU_Triangle (f = fCPU / (32 * (t + 1))) */
  view(cpuHz: number): ChannelView {
    const wave = new Float32Array(32);
    for (let i = 0; i < 32; i++) wave[i] = SEQ[i] / 15;
    return { name: 'triangle', wave, state: { enabled: +this.enabled, length: this.length, period: this.period, hz: cpuHz / (32 * (this.period + 1)), linear: this.linear, step: this.seq } };
  }

  save(w: StateWriter): void {
    w.i(this.length); w.b(this.enabled); w.b(this.control); w.i(this.linearReload); w.i(this.linear); w.b(this.reload);
    w.i(this.period); w.i(this.timer); w.i(this.seq);
  }

  load(r: StateReader): void {
    this.length = r.i(); this.enabled = r.b(); this.control = r.b(); this.linearReload = r.i(); this.linear = r.i(); this.reload = r.b();
    this.period = r.i(); this.timer = r.i(); this.seq = r.i();
    this.output = SEQ[this.seq];
  }
}
