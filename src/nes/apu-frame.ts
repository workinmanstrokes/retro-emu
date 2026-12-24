// The APU's frame counter and pulse 1's length counter only: just enough for blargg's CPU tests, which use
// the frame IRQ as their IRQ source (cpu_interrupts) and the length counter as a stopwatch (instr_timing).
// Task 8 replaces this file with the full APU.
// src: docs/hardware/nes/apu.md §1-2 and §3 (length counter), https://www.nesdev.org/wiki/APU_Frame_Counter

const FOUR_STEP = 29830; // CPU cycles per 4-step frame; flag set at 29828, 29829 and 0 (wrap)
const FIVE_STEP = 37282;
const HALF_FRAME = [14913, 29829]; // 4-step mode, in CPU cycles after the sequence restarts; 5-step uses 14913, 37281
// src: docs/hardware/nes/apu.md §3 "Length counter" table
const LENGTHS = [10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14, 12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30];

export class ApuFrame {
  irqFlag = false;
  private mode5 = false;
  private inhibit = false;
  private c = 0;
  private delay = 0; // cycles until a $4017 write restarts the sequence
  private enabled1 = false; // $4015 bit 0
  private halt1 = false; // $4000 bit 5
  private len1 = 0;

  /** `slowAlign`: the write landed on the CPU cycle that takes one extra cycle to apply
   * ("3 CPU cycles after the write, 4 if it lands between APU cycles"). Which CPU parity that is was
   * found against blargg's 4-irq_and_dma; the bus owns the parity convention. */
  write(addr: number, v: number, slowAlign: boolean): void {
    switch (addr) {
      case 0x4000: this.halt1 = (v & 0x20) !== 0; break;
      case 0x4003: if (this.enabled1) this.len1 = LENGTHS[v >> 3]; break;
      case 0x4015:
        this.enabled1 = (v & 1) !== 0;
        if (!this.enabled1) this.len1 = 0;
        break;
      case 0x4017:
        this.mode5 = (v & 0x80) !== 0;
        this.inhibit = (v & 0x40) !== 0;
        if (this.inhibit) this.irqFlag = false; // $00/$80 don't clear it; $40/$C0 do
        this.delay = slowAlign ? 4 : 3;
        if (this.mode5) this.halfFrame(); // 5-step mode clocks immediately
        break;
    }
  }

  /** $4015 read: bit 6 frame IRQ (cleared by the read), bit 0 pulse 1 length counter non-zero. */
  readStatus(): number {
    const v = (this.irqFlag ? 0x40 : 0) | (this.len1 > 0 ? 1 : 0);
    this.irqFlag = false;
    return v;
  }

  private halfFrame(): void {
    if (this.len1 > 0 && !this.halt1) this.len1--;
  }

  tick(): void {
    if (this.delay > 0 && --this.delay === 0) { this.c = 0; return; }
    let wrapped = false;
    if (++this.c >= (this.mode5 ? FIVE_STEP : FOUR_STEP)) { this.c = 0; wrapped = true; }
    if (this.c === HALF_FRAME[0] || this.c === (this.mode5 ? FIVE_STEP - 1 : HALF_FRAME[1])) this.halfFrame();
    if (!this.mode5 && !this.inhibit && (wrapped || this.c === FOUR_STEP - 2 || this.c === FOUR_STEP - 1)) this.irqFlag = true;
  }

  reset(): void {
    this.irqFlag = this.mode5 = this.inhibit = false; // power-up acts as $4017 = $00
    this.c = this.delay = 0;
    this.enabled1 = this.halt1 = false;
    this.len1 = 0;
  }

  serialize(): Uint8Array {
    const out = new Uint8Array(10);
    new DataView(out.buffer).setUint32(0, this.c, true);
    out[4] = +this.irqFlag | (+this.mode5 << 1) | (+this.inhibit << 2) | (+this.enabled1 << 3) | (+this.halt1 << 4);
    out[5] = this.delay;
    out[6] = this.len1;
    return out;
  }

  deserialize(d: Uint8Array): void {
    if (d.length !== 10) throw new Error(`APU state must be 10 bytes, got ${d.length}`);
    this.c = new DataView(d.buffer, d.byteOffset).getUint32(0, true);
    this.irqFlag = (d[4] & 1) !== 0; this.mode5 = (d[4] & 2) !== 0; this.inhibit = (d[4] & 4) !== 0;
    this.enabled1 = (d[4] & 8) !== 0; this.halt1 = (d[4] & 16) !== 0;
    this.delay = d[5];
    this.len1 = d[6];
  }
}
