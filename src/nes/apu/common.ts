// Pieces shared by the sound channels: the length table, the volume envelope and save-state helpers.

// src: https://www.nesdev.org/wiki/APU_Length_Counter (table), docs/hardware/nes/apu.md §3
export const LENGTHS = [
  10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14,
  12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30,
];

/** Volume envelope of the pulse and noise channels. src: https://www.nesdev.org/wiki/APU_Envelope */
export class Envelope {
  loop = false; // $4000 bit 5; the length counter's halt flag is the same bit
  constant = false; // bit 4: constant volume
  volume = 0; // bits 3-0
  start = false;
  private divider = 0;
  private decay = 0;

  write(v: number): void {
    this.loop = (v & 0x20) !== 0;
    this.constant = (v & 0x10) !== 0;
    this.volume = v & 15;
  }

  /** Quarter-frame clock. */
  clock(): void {
    if (this.start) {
      this.start = false;
      this.decay = 15;
      this.divider = this.volume;
    } else if (this.divider === 0) {
      this.divider = this.volume;
      if (this.decay > 0) this.decay--;
      else if (this.loop) this.decay = 15;
    } else {
      this.divider--;
    }
  }

  out(): number { return this.constant ? this.volume : this.decay; }

  save(w: StateWriter): void { w.b(this.loop); w.b(this.constant); w.i(this.volume); w.b(this.start); w.i(this.divider); w.i(this.decay); }
  load(r: StateReader): void { this.loop = r.b(); this.constant = r.b(); this.volume = r.i(); this.start = r.b(); this.divider = r.i(); this.decay = r.i(); }
}

/** What the debug panel shows for one channel: named numbers (hz is the pitch) and one cycle of its shape (0-1). */
export interface ChannelView { name: string; state: Record<string, number>; wave: Float32Array }

export const NEVER = 0x7fffffff; // "no event ahead" for the quiet-cycle lookahead

/** Save states are flat lists of 32-bit integers; every chip writes a fixed number of them. */
export class StateWriter {
  private readonly a: number[] = [];
  i(n: number): void { this.a.push(n | 0); }
  b(v: boolean): void { this.a.push(v ? 1 : 0); }
  bytes(): Uint8Array { return new Uint8Array(new Int32Array(this.a).buffer); }
}

export class StateReader {
  private at = 0;
  private readonly a: Int32Array;
  constructor(d: Uint8Array) {
    if (d.length % 4 !== 0) throw new Error('APU state is not a whole number of words');
    this.a = new Int32Array(d.length / 4);
    new Uint8Array(this.a.buffer).set(d);
  }
  i(): number { return this.a[this.at++]; }
  b(): boolean { return this.a[this.at++] !== 0; }
  get done(): boolean { return this.at === this.a.length; }
}
