// DMC sample channel ($4010-$4013). src: https://www.nesdev.org/wiki/APU_DMC, docs/hardware/nes/apu.md §7
// The channel only raises a DMA request; the bus runs the stall (halt, dummy, alignment, fetch) and calls `fetch`.
import type { ApuTiming } from '../../core/region';
import type { ChannelView, StateReader, StateWriter } from './common';

export class Dmc {
  irqFlag = false;
  /** The sample buffer is empty and bytes remain: the memory reader wants the bus. */
  dmaPending = false;
  level = 0; // 7-bit output
  private irqEnable = false;
  private loop = false;
  private period: number;
  private timer: number;
  private sampleAddr = 0xc000;
  private sampleLen = 1;
  private addr = 0xc000;
  private bytesLeft = 0;
  private buffer = 0;
  private bufferEmpty = true;
  private shift = 0;
  private bitsLeft = 8;
  private silence = true;
  private dmaDelay = 0; // cycles until a request raised by a $4015 write reaches the bus

  constructor(private readonly periods: ApuTiming['dmcPeriods'], private readonly read: (a: number) => number) {
    this.period = this.timer = periods[0];
  }

  get active(): boolean { return this.bytesLeft > 0; }

  write(reg: number, v: number): void {
    switch (reg) {
      case 0:
        this.irqEnable = (v & 0x80) !== 0;
        this.loop = (v & 0x40) !== 0;
        this.period = this.periods[v & 15];
        if (!this.irqEnable) this.irqFlag = false;
        break;
      case 1: this.level = v & 0x7f; break; // loads the output level directly, even while playing
      case 2: this.sampleAddr = 0xc000 | (v << 6); break; // $C000 + A * 64
      case 3: this.sampleLen = (v << 4) | 1; break; // L * 16 + 1
    }
  }

  /** $4015 write, bit 4. Any write clears the DMC interrupt flag. */
  setEnabled(on: boolean): void {
    this.irqFlag = false;
    if (!on) { this.bytesLeft = 0; this.dmaPending = false; this.dmaDelay = 0; return; }
    if (this.bytesLeft === 0) { this.addr = this.sampleAddr; this.bytesLeft = this.sampleLen; }
    // The load DMA runs a couple of cycles after the write. src: https://www.nesdev.org/wiki/DMA#DMC_DMA
    if (this.bufferEmpty && !this.dmaPending && this.dmaDelay === 0) this.dmaDelay = 2;
  }

  /** The memory reader's fetch, called by the bus on the DMA's get cycle. */
  fetch(): void {
    this.dmaPending = false;
    if (!this.bufferEmpty || this.bytesLeft === 0) return;
    this.buffer = this.read(this.addr);
    this.bufferEmpty = false;
    this.addr = ((this.addr + 1) & 0x7fff) | 0x8000; // $FFFF wraps to $8000
    if (--this.bytesLeft === 0) {
      if (this.loop) { this.addr = this.sampleAddr; this.bytesLeft = this.sampleLen; } // a looped sample never raises the IRQ
      else if (this.irqEnable) this.irqFlag = true;
    }
  }

  /** Every CPU cycle. */
  clockTimer(): void {
    if (this.dmaDelay > 0 && --this.dmaDelay === 0 && this.bufferEmpty && this.bytesLeft > 0) this.dmaPending = true;
    if (this.timer > 1) { this.timer--; return; }
    this.timer = this.period;
    if (!this.silence) {
      if (this.shift & 1) { if (this.level <= 125) this.level += 2; }
      else if (this.level >= 2) this.level -= 2;
      this.shift >>= 1;
    }
    if (--this.bitsLeft === 0) {
      this.bitsLeft = 8;
      if (this.bufferEmpty) this.silence = true;
      else {
        this.silence = false;
        this.shift = this.buffer;
        this.bufferEmpty = true;
        if (this.bytesLeft > 0) this.dmaPending = true;
      }
    }
  }

  /** CPU cycles until the timer or a pending load DMA does something. */
  quiet(): number {
    const t = this.timer > 1 ? this.timer - 1 : 0;
    return this.dmaDelay > 0 && this.dmaDelay - 1 < t ? this.dmaDelay - 1 : t;
  }

  /** Skips `n <= quiet()` cycles. */
  advance(n: number): void {
    this.timer -= n;
    if (this.dmaDelay > 0) this.dmaDelay -= n;
  }

  powerOn(): void {
    this.irqFlag = this.dmaPending = false;
    this.level = 0;
    this.irqEnable = this.loop = false;
    this.period = this.timer = this.periods[0];
    this.sampleAddr = this.addr = 0xc000;
    this.sampleLen = 1;
    this.bytesLeft = 0;
    this.buffer = this.shift = 0;
    this.bufferEmpty = true;
    this.bitsLeft = 8;
    this.silence = true;
    this.dmaDelay = 0;
  }

  /** Reset acts like a $4015 write of $00. */
  softReset(): void {
    this.setEnabled(false);
  }

  /** The shape is the 7-bit output level as a flat line. */
  view(): ChannelView {
    return { name: 'dmc', wave: new Float32Array(32).fill(this.level / 127), state: { enabled: +this.active, level: this.level, rate: this.period, loop: +this.loop, irq: +this.irqFlag, address: this.addr, left: this.bytesLeft, sampleAddress: this.sampleAddr, sampleLength: this.sampleLen } };
  }

  save(w: StateWriter): void {
    w.b(this.irqFlag); w.b(this.dmaPending); w.i(this.level); w.b(this.irqEnable); w.b(this.loop); w.i(this.period); w.i(this.timer);
    w.i(this.sampleAddr); w.i(this.sampleLen); w.i(this.addr); w.i(this.bytesLeft); w.i(this.buffer); w.b(this.bufferEmpty);
    w.i(this.shift); w.i(this.bitsLeft); w.b(this.silence); w.i(this.dmaDelay);
  }

  load(r: StateReader): void {
    this.irqFlag = r.b(); this.dmaPending = r.b(); this.level = r.i(); this.irqEnable = r.b(); this.loop = r.b(); this.period = r.i(); this.timer = r.i();
    this.sampleAddr = r.i(); this.sampleLen = r.i(); this.addr = r.i(); this.bytesLeft = r.i(); this.buffer = r.i(); this.bufferEmpty = r.b();
    this.shift = r.i(); this.bitsLeft = r.i(); this.silence = r.b(); this.dmaDelay = r.i();
  }
}
