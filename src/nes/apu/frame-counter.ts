// The frame counter: 4- and 5-step sequences, the frame IRQ and the $4017 write rules.
// src: https://www.nesdev.org/wiki/APU_Frame_Counter, docs/hardware/nes/apu.md §2. Step times and periods come
// from the region (see core/region.ts); the CPU-cycle figures 7457/14913/22371/29829/37281 are the wiki's APU-cycle
// table converted with its "additional delay of one CPU cycle".
import type { ApuTiming, FrameStep } from '../../core/region';
import type { StateReader, StateWriter } from './common';

export const QUARTER = 1;
export const HALF = 2;

export class FrameCounter {
  irqFlag = false;
  private mode5 = false;
  private inhibit = false;
  private pendingMode5 = false; // the mode a $4017 write asked for, applied when its delay ends
  private c = 0; // CPU cycles since the sequence restarted
  private delay = 0; // cycles until a $4017 write restarts the sequence
  private next = 0; // index of the next step in the current mode
  private nextEvent = 0; // the next cycle `event()` must run, so ordinary cycles only count
  private readonly at4: number[];
  private readonly at5: number[];
  private readonly half4: boolean[];
  private readonly half5: boolean[];

  constructor(private readonly t: ApuTiming) {
    const split = (s: FrameStep[]): [number[], boolean[]] => [s.map((x) => x.at), s.map((x) => x.half)];
    [this.at4, this.half4] = split(t.frame4.steps);
    [this.at5, this.half5] = split(t.frame5.steps);
  }

  /** `slowAlign`: the write landed on the CPU cycle that takes one extra cycle to apply ("3 CPU cycles after
   * the write, 4 if it lands between APU cycles"). Which parity that is was found against blargg's
   * 4-irq_and_dma; the bus owns the get/put convention and passes `isGetCycle()` here. */
  write(v: number, slowAlign: boolean): void {
    this.pendingMode5 = (v & 0x80) !== 0;
    this.inhibit = (v & 0x40) !== 0;
    if (this.inhibit) this.irqFlag = false; // $00/$80 don't clear it; $40/$C0 do
    this.delay = slowAlign ? 4 : 3;
  }

  /** One CPU cycle. Returns the clocks due this cycle (QUARTER, HALF bits). */
  tick(): number {
    if (this.delay > 0 && --this.delay === 0) {
      this.mode5 = this.pendingMode5; // the new mode only takes effect now
      this.c = 0;
      this.next = 0;
      this.schedule();
      return this.mode5 ? QUARTER | HALF : 0; // 5-step mode clocks right after the delay, not at write time
    }
    if (++this.c < this.nextEvent) return 0; // nothing happens on most cycles
    return this.event();
  }

  /** The cycle the sequence does something: a step, the IRQ flag, or the wrap. */
  private event(): number {
    const four = !this.mode5;
    let wrapped = false;
    if (this.c >= (four ? this.t.frame4.period : this.t.frame5.period)) { this.c = 0; this.next = 0; wrapped = true; }
    let clocks = 0;
    const at = four ? this.at4 : this.at5;
    if (this.c === at[this.next]) {
      clocks = QUARTER | ((four ? this.half4 : this.half5)[this.next] ? HALF : 0);
      this.next++;
    }
    if (four && !this.inhibit && (wrapped || this.c === this.t.frame4.irqAt || this.c === this.t.frame4.irqAt + 1)) this.irqFlag = true;
    this.schedule();
    return clocks;
  }

  /** Works out `nextEvent`, the first cycle after `c` that needs `event()`. */
  private schedule(): void {
    const four = !this.mode5;
    let n = four ? this.t.frame4.period : this.t.frame5.period;
    const at = four ? this.at4 : this.at5;
    if (this.next < at.length && at[this.next] > this.c && at[this.next] < n) n = at[this.next];
    if (four) {
      const i = this.t.frame4.irqAt;
      if (i > this.c && i < n) n = i;
      else if (i + 1 > this.c && i + 1 < n) n = i + 1;
    }
    this.nextEvent = n;
  }

  /** Cycles from now that pass with no clock, flag change or write-delay expiry (see Apu.tick's skipping). */
  quiet(): number {
    const q = this.nextEvent - this.c - 1;
    return this.delay > 0 && this.delay - 1 < q ? this.delay - 1 : q;
  }

  /** Skips `n <= quiet()` cycles. */
  advance(n: number): void {
    this.c += n;
    if (this.delay > 0) this.delay -= n;
  }

  /** Power-up acts as $4017 = $00 (4-step, IRQ enabled). */
  powerOn(): void {
    this.irqFlag = this.mode5 = this.inhibit = this.pendingMode5 = false;
    this.c = this.delay = this.next = 0;
    this.schedule();
  }

  /** Reset keeps the $4017 mode (hardware behaves as if the last value were written again). */
  softReset(): void {
    this.pendingMode5 = this.mode5;
    if (this.inhibit) this.irqFlag = false;
    this.delay = 3;
  }

  save(w: StateWriter): void {
    w.b(this.irqFlag); w.b(this.mode5); w.b(this.inhibit); w.b(this.pendingMode5); w.i(this.c); w.i(this.delay); w.i(this.next);
  }

  load(r: StateReader): void {
    this.irqFlag = r.b(); this.mode5 = r.b(); this.inhibit = r.b(); this.pendingMode5 = r.b(); this.c = r.i(); this.delay = r.i(); this.next = r.i();
    this.schedule();
  }
}
