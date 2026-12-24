// The 2A03's sound unit: two pulse channels, triangle, noise and DMC, the frame counter and the mixer.
// `tick()` is one CPU cycle. The bus calls it once per cycle, before that cycle's CPU access.
// src: https://www.nesdev.org/wiki/APU, docs/hardware/nes/apu.md
//
// DMC DMA: the channel only raises `dmcDmaPending`; the bus owns the stall (it halts the CPU on a read cycle,
// idles, aligns to a get cycle) and then calls `dmcFetch()`. src: docs/hardware/nes/memory-map.md §5.
import type { RegionTiming } from '../../core/region';
import { StateReader, StateWriter } from './common';
import { Dmc } from './dmc';
import { FrameCounter, HALF } from './frame-counter';
import { PULSE_TABLE, Resampler, TND_TABLE } from './mixer';
import { Noise } from './noise';
import { Pulse } from './pulse';
import { Triangle } from './triangle';

const STATE_VERSION = 1;

export class Apu {
  private readonly frame: FrameCounter;
  private readonly p1 = new Pulse(true);
  private readonly p2 = new Pulse(false);
  private readonly tri = new Triangle();
  private readonly noise: Noise;
  private readonly dmc: Dmc;
  private readonly out: Resampler;
  private oddCycle = false; // pulse timers run every other CPU cycle
  private irqOut = false;

  constructor(region: RegionTiming, dmcRead: (a: number) => number, private readonly onIrq: (on: boolean) => void) {
    this.frame = new FrameCounter(region.apu);
    this.noise = new Noise(region.apu.noisePeriods);
    this.dmc = new Dmc(region.apu.dmcPeriods, dmcRead);
    this.out = new Resampler(region.cpuHz);
  }

  /** The DMC wants a byte: the bus must stall the CPU and call `dmcFetch()` on a get cycle. */
  get dmcDmaPending(): boolean { return this.dmc.dmaPending; }

  /** The DMA's get cycle: reads the byte through the `dmcRead` callback. */
  dmcFetch(): void {
    this.dmc.fetch();
    this.updateIrq();
  }

  /** The wired-OR of the frame IRQ and the DMC IRQ (what drives the CPU's /IRQ). */
  get irq(): boolean { return this.frame.irqFlag || this.dmc.irqFlag; }

  setSampleRate(hz: number): void { this.out.setSampleRate(hz); }
  drain(out: Float32Array): number { return this.out.drain(out); }

  tick(): void {
    const clocks = this.frame.tick();
    if (clocks !== 0) {
      this.p1.clockQuarter(); this.p2.clockQuarter(); this.tri.clockQuarter(); this.noise.clockQuarter();
      if ((clocks & HALF) !== 0) { this.p1.clockHalf(); this.p2.clockHalf(); this.tri.clockHalf(); this.noise.clockHalf(); }
    }
    this.oddCycle = !this.oddCycle;
    if (this.oddCycle) { this.p1.clockTimer(); this.p2.clockTimer(); }
    this.tri.clockTimer();
    this.noise.clockTimer();
    this.dmc.clockTimer();
    this.out.push(PULSE_TABLE[this.p1.output + this.p2.output] + TND_TABLE[3 * this.tri.output + 2 * this.noise.output + this.dmc.level]);
    this.updateIrq();
  }

  /** $4015 is the only readable register. The frame IRQ flag clears on the read; the DMC's does not. */
  cpuRead(a: number): number {
    if (a !== 0x4015) return 0;
    const v = (this.dmc.irqFlag ? 0x80 : 0) | (this.frame.irqFlag ? 0x40 : 0) | (this.dmc.active ? 0x10 : 0) |
      (this.noise.length > 0 ? 8 : 0) | (this.tri.length > 0 ? 4 : 0) | (this.p2.length > 0 ? 2 : 0) | (this.p1.length > 0 ? 1 : 0);
    this.frame.irqFlag = false;
    this.updateIrq();
    return v;
  }

  /** `onGetCycle`: the write happens on a get cycle (from the bus's `isGetCycle()`, the one parity source);
   * the frame counter needs it for its 3-or-4 cycle write delay. */
  cpuWrite(a: number, v: number, onGetCycle = false): void {
    if (a < 0x4008) (a < 0x4004 ? this.p1 : this.p2).write(a & 3, v);
    else if (a < 0x400c) this.tri.write(a & 3, v);
    else if (a < 0x4010) this.noise.write(a & 3, v);
    else if (a < 0x4014) this.dmc.write(a & 3, v);
    else if (a === 0x4015) {
      this.p1.setEnabled((v & 1) !== 0); this.p2.setEnabled((v & 2) !== 0);
      this.tri.setEnabled((v & 4) !== 0); this.noise.setEnabled((v & 8) !== 0);
      this.dmc.setEnabled((v & 16) !== 0);
    } else if (a === 0x4017) this.frame.write(v, onGetCycle);
    this.updateIrq();
  }

  powerOn(): void {
    this.frame.powerOn();
    this.noise.powerOn();
    this.dmc.powerOn();
    for (const c of [this.p1, this.p2, this.tri, this.noise]) { c.setEnabled(false); }
    this.oddCycle = false;
    this.updateIrq();
  }

  /** Reset acts like writing $00 to $4015 and keeps the $4017 mode; the noise LFSR is left alone. */
  softReset(): void {
    for (const c of [this.p1, this.p2, this.tri, this.noise]) { c.setEnabled(false); }
    this.dmc.softReset();
    this.frame.softReset();
    this.updateIrq();
  }

  private updateIrq(): void {
    const on = this.frame.irqFlag || this.dmc.irqFlag;
    if (on !== this.irqOut) { this.irqOut = on; this.onIrq(on); }
  }

  serialize(): Uint8Array {
    const w = new StateWriter();
    w.i(STATE_VERSION);
    this.frame.save(w); this.p1.save(w); this.p2.save(w); this.tri.save(w); this.noise.save(w); this.dmc.save(w);
    w.b(this.oddCycle);
    return w.bytes();
  }

  deserialize(d: Uint8Array): void {
    const r = new StateReader(d);
    if (r.i() !== STATE_VERSION) throw new Error('APU state has the wrong version');
    this.frame.load(r); this.p1.load(r); this.p2.load(r); this.tri.load(r); this.noise.load(r); this.dmc.load(r);
    this.oddCycle = r.b();
    if (!r.done) throw new Error('APU state has the wrong size');
    this.irqOut = !this.irq; // force the callback so the CPU's line matches the restored flags
    this.updateIrq();
  }
}
