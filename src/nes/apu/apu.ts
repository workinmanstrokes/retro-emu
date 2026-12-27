// The 2A03's sound unit: two pulse channels, triangle, noise and DMC, the frame counter and the mixer.
// `tick()` is one CPU cycle. The bus calls it once per cycle, before that cycle's CPU access.
// src: https://www.nesdev.org/wiki/APU, docs/hardware/nes/apu.md
//
// DMC DMA: the channel only raises `dmcDmaPending`; the bus owns the stall (it halts the CPU on a read cycle,
// idles, aligns to a get cycle) and then calls `dmcFetch()`. src: docs/hardware/nes/memory-map.md §5.
import type { RegionTiming } from '../../core/region';
import { type ChannelView, StateReader, StateWriter } from './common';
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
  private readonly cpuHz: number;
  private oddCycle = false; // pulse timers run every other CPU cycle
  /** Off in tests that check the skipping against the plain cycle-by-cycle result. */
  lookahead = true;
  private skip = 0; // quiet cycles still to come (see tick)
  private elapsed = 0; // quiet cycles already passed whose timer updates are owed
  private level = 0; // the mixer level over the quiet stretch
  private irqOut = false;

  constructor(region: RegionTiming, dmcRead: (a: number) => number, private readonly onIrq: (on: boolean) => void) {
    this.frame = new FrameCounter(region.apu);
    this.noise = new Noise(region.apu.noisePeriods);
    this.dmc = new Dmc(region.apu.dmcPeriods, dmcRead);
    this.out = new Resampler(region.cpuHz);
    this.cpuHz = region.cpuHz;
  }

  /** The DMC wants a byte: the bus must stall the CPU and call `dmcFetch()` on a get cycle. */
  get dmcDmaPending(): boolean { return this.dmc.dmaPending; }

  /** The DMA's get cycle: reads the byte through the `dmcRead` callback. */
  dmcFetch(): void {
    this.sync();
    this.dmc.fetch();
    this.updateIrq();
  }

  /** The wired-OR of the frame IRQ and the DMC IRQ (what drives the CPU's /IRQ). */
  get irq(): boolean { return this.frame.irqFlag || this.dmc.irqFlag; }

  setSampleRate(hz: number): void { this.sync(); this.out.setSampleRate(hz); }
  drain(out: Float32Array): number { this.sync(); return this.out.drain(out); }

  /** One CPU cycle. Most cycles change nothing (every timer is just counting down), so after a cycle that did
   * something we work out how many following cycles are guaranteed quiet; those are only counted in `elapsed`
   * (their unchanged mixer level goes to the resampler in one run, in `sync`). The timers are caught up (`advance`) before the next
   * cycle that matters and before any register access. */
  tick(): void {
    if (this.skip > 0) {
      this.skip--;
      this.elapsed++;
      return;
    }
    this.sync();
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
    this.level = this.mix();
    this.out.pushRun(this.level, 1);
    if (this.frame.irqFlag && !this.irqOut) this.updateIrq(); // the only way a tick raises the line (the DMC's flag is set in dmcFetch)
    this.skip = this.lookahead ? this.quiet() : 0;
  }

  /** Catches the timers up with the cycles `tick` skipped. */
  private sync(): void {
    this.skip = 0;
    const n = this.elapsed;
    if (n === 0) return;
    this.elapsed = 0;
    this.out.pushRun(this.level, n); // the quiet cycles all had the same level
    this.p1.advance(this.oddCycle ? n >> 1 : (n + 1) >> 1); // pulse timers clock on the cycles that turn oddCycle on
    this.p2.advance(this.oddCycle ? n >> 1 : (n + 1) >> 1);
    if ((n & 1) === 1) this.oddCycle = !this.oddCycle;
    this.frame.advance(n);
    this.tri.advance(n);
    this.noise.advance(n);
    this.dmc.advance(n);
  }

  /** The number of following cycles in which nothing can change. */
  private quiet(): number {
    const q = Math.min(this.frame.quiet(), this.p1.quiet(), this.p2.quiet(), this.tri.quiet(), this.noise.quiet(), this.dmc.quiet());
    return q < 0 ? 0 : q;
  }

  private mix(): number {
    return PULSE_TABLE[this.p1.output + this.p2.output] + TND_TABLE[3 * this.tri.output + 2 * this.noise.output + this.dmc.level];
  }

  /** $4015 is the only readable register. The frame IRQ flag clears on the read; the DMC's does not. */
  cpuRead(a: number): number {
    if (a !== 0x4015) return 0;
    this.sync();
    const v = (this.dmc.irqFlag ? 0x80 : 0) | (this.frame.irqFlag ? 0x40 : 0) | (this.dmc.active ? 0x10 : 0) |
      (this.noise.length > 0 ? 8 : 0) | (this.tri.length > 0 ? 4 : 0) | (this.p2.length > 0 ? 2 : 0) | (this.p1.length > 0 ? 1 : 0);
    this.frame.irqFlag = false;
    this.updateIrq();
    return v;
  }

  /** `onGetCycle`: the write happens on a get cycle (from the bus's `isGetCycle()`, the one parity source);
   * the frame counter needs it for its 3-or-4 cycle write delay. */
  cpuWrite(a: number, v: number, onGetCycle = false): void {
    this.sync();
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

  /** Debug panel snapshot of the five channels. Only catches the timers up (no register is read), so it can't change the sound. */
  channelViews(): ChannelView[] {
    this.sync();
    return [this.p1.view('pulse1', this.cpuHz), this.p2.view('pulse2', this.cpuHz), this.tri.view(this.cpuHz), this.noise.view(), this.dmc.view()];
  }

  powerOn(): void {
    this.sync();
    this.frame.powerOn();
    this.noise.powerOn();
    this.dmc.powerOn();
    for (const c of [this.p1, this.p2, this.tri, this.noise]) { c.setEnabled(false); }
    this.oddCycle = false;
    this.level = this.mix();
    this.updateIrq();
  }

  /** Reset acts like writing $00 to $4015 and keeps the $4017 mode; the noise LFSR is left alone. */
  softReset(): void {
    this.sync();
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
    this.sync();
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
    this.skip = this.elapsed = 0;
    this.level = this.mix();
    this.irqOut = !this.irq; // force the callback so the CPU's line matches the restored flags
    this.updateIrq();
  }
}
