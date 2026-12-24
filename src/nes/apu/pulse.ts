// Pulse channels ($4000-$4007). src: https://www.nesdev.org/wiki/APU_Pulse, docs/hardware/nes/apu.md §4
import { type ChannelView, Envelope, LENGTHS, NEVER, type StateReader, type StateWriter } from './common';

// Duty waveforms stepped 0..7. src: https://www.nesdev.org/wiki/APU_Pulse (duty table, "0 1 0 0 0 0 0 0" etc.)
const DUTY = [
  0, 1, 0, 0, 0, 0, 0, 0,
  0, 1, 1, 0, 0, 0, 0, 0,
  0, 1, 1, 1, 1, 0, 0, 0,
  1, 0, 0, 1, 1, 1, 1, 1,
];

export class Pulse {
  readonly env = new Envelope();
  length = 0;
  enabled = false;
  /** The channel's current output (0-15), refreshed whenever one of its inputs changes. */
  output = 0;
  private duty = 0;
  private period = 0;
  private timer = 0;
  private seq = 0;
  private sweepEnabled = false;
  private sweepPeriod = 0;
  private sweepNegate = false;
  private sweepShift = 0;
  private sweepDiv = 0;
  private sweepReload = false;
  /** src: https://www.nesdev.org/wiki/APU_Pulse#Sweep_unit: pulse 1 negates by one's complement. */
  constructor(private readonly onesComplement: boolean) {}

  write(reg: number, v: number): void {
    switch (reg) {
      case 0: this.duty = v >> 6; this.env.write(v); break;
      case 1:
        this.sweepEnabled = (v & 0x80) !== 0;
        this.sweepPeriod = (v >> 4) & 7;
        this.sweepNegate = (v & 8) !== 0;
        this.sweepShift = v & 7;
        this.sweepReload = true;
        this.updateMute();
        break;
      case 2: this.period = (this.period & 0x700) | v; this.updateMute(); break;
      case 3:
        this.period = (this.period & 0xff) | ((v & 7) << 8);
        this.updateMute();
        if (this.enabled) this.length = LENGTHS[v >> 3];
        this.seq = 0; // restarts the sequencer, not the timer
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

  private target(): number {
    const change = this.period >> this.sweepShift;
    const t = this.sweepNegate ? this.period - change - (this.onesComplement ? 1 : 0) : this.period + change;
    return t < 0 ? 0 : t;
  }

  /** Cached: only a change to the period or the sweep registers can change it. */
  private mute = true;
  private updateMute(): void { this.mute = this.period < 8 || this.target() > 0x7ff; }

  /** Every APU cycle (2 CPU cycles). */
  clockTimer(): void {
    if (this.timer === 0) {
      this.timer = this.period;
      this.seq = (this.seq + 1) & 7;
      this.refresh();
    } else this.timer--;
  }

  /** APU cycles (2 CPU cycles each) until the output can change by itself; a silent channel never does. */
  quiet(): number { return this.length === 0 || this.mute ? NEVER : 2 * this.timer; }

  /** Skips `clocks` timer clocks. Only a silent channel can wrap, where the sequencer phase just keeps counting. */
  advance(clocks: number): void {
    if (clocks <= this.timer) { this.timer -= clocks; return; }
    const m = clocks - (this.timer + 1);
    this.seq = (this.seq + 1 + Math.floor(m / (this.period + 1))) & 7;
    this.timer = this.period - (m % (this.period + 1));
  }

  clockQuarter(): void { this.env.clock(); this.refresh(); }

  clockHalf(): void {
    if (this.length > 0 && !this.env.loop) this.length--;
    if (this.sweepDiv === 0 && this.sweepEnabled && this.sweepShift > 0 && !this.mute) { this.period = this.target(); this.updateMute(); }
    if (this.sweepDiv === 0 || this.sweepReload) {
      this.sweepDiv = this.sweepPeriod;
      this.sweepReload = false;
    } else this.sweepDiv--;
    this.refresh();
  }

  private refresh(): void {
    this.output = this.length === 0 || DUTY[(this.duty << 3) | this.seq] === 0 || this.mute ? 0 : this.env.out();
  }

  /** Read-only snapshot for the debug panel; the shape is the duty pattern at the current volume.
   * src: https://www.nesdev.org/wiki/APU_Pulse (f = fCPU / (16 * (t + 1))) */
  view(name: string, cpuHz: number): ChannelView {
    const volume = this.env.out();
    const wave = new Float32Array(32);
    for (let i = 0; i < 32; i++) wave[i] = DUTY[(this.duty << 3) | (i >> 2)] ? volume / 15 : 0;
    return { name, wave, state: { enabled: +this.enabled, length: this.length, period: this.period, hz: cpuHz / (16 * (this.period + 1)), duty: this.duty, volume, constant: +this.env.constant, muted: +this.mute, sweepShift: this.sweepShift } };
  }

  save(w: StateWriter): void {
    this.env.save(w);
    w.i(this.length); w.b(this.enabled); w.i(this.duty); w.i(this.period); w.i(this.timer); w.i(this.seq);
    w.b(this.sweepEnabled); w.i(this.sweepPeriod); w.b(this.sweepNegate); w.i(this.sweepShift); w.i(this.sweepDiv); w.b(this.sweepReload);
  }

  load(r: StateReader): void {
    this.env.load(r);
    this.length = r.i(); this.enabled = r.b(); this.duty = r.i(); this.period = r.i(); this.timer = r.i(); this.seq = r.i();
    this.sweepEnabled = r.b(); this.sweepPeriod = r.i(); this.sweepNegate = r.b(); this.sweepShift = r.i(); this.sweepDiv = r.i(); this.sweepReload = r.b();
    this.updateMute();
    this.refresh();
  }
}
