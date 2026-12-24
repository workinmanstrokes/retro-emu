// The CPU's memory map, the cycle clock and OAM DMA. Every CPU bus access is one CPU cycle, and each cycle
// advances the rest of the machine (3 PPU dots, 1 APU tick).
//
// Tick order: per cycle, the clock and APU tick and PPU_DOTS_BEFORE (2) PPU dots run, then the CPU access,
// then the remaining dot, then the NMI/IRQ lines are synced so the CPU's end-of-cycle poll (cpu6502 polls after
// each access) sees them. A $2002 read in the cycle covering dots D..D+2 therefore sees the PPU after dot D+1,
// while an NMI raised on dot D+2 is already polled that same cycle.
// The 2/1 split is an empirical CPU/PPU alignment, found by sweeping it against blargg's 2-nmi_and_brk
// (fails with 0 or 1) and 3-nmi_and_irq (fails with 3). Task 6 must re-check it against ppu_vbl_nmi: the
// suppression of NMI/flag on a same-dot $2002 read is not modelled yet.
// src: docs/hardware/nes/memory-map.md §1, §2 (open bus), §4 (OAM DMA); docs/hardware/nes/controllers.md
import { REGIONS } from '../core/region';
import { ApuFrame } from './apu-frame';
import type { CpuBus } from './cpu6502';
import { Controllers } from './controller';
import type { Mapper } from './mappers/mapper';
import { PpuStub } from './ppu-stub';

const DOTS_PER_CPU_CYCLE = REGIONS.ntsc.cpuDivider / REGIONS.ntsc.ppuDivider; // 3

// How many of a cycle's 3 PPU dots run before the CPU's access; the rest run after it, before the CPU polls
// its interrupt lines at the end of the cycle. A $2002 read therefore sees the PPU PPU_DOTS_BEFORE dots into
// the cycle, while an NMI raised in the last dot is already polled this cycle. Found by experiment against
// blargg: 2-nmi_and_brk fails with 0 or 1 and 3-nmi_and_irq fails with 3, so 2 is the only value that passes both.
// src: https://www.nesdev.org/wiki/CPU_interrupts, https://www.nesdev.org/wiki/Cycle_reference_chart
const GET_PARITY = 0; // cycle indexes with this low bit are "get" cycles
const PPU_DOTS_BEFORE = 2;

export interface InterruptSink {
  nmi(): void;
  irq(line: boolean): void;
}

export class Bus implements CpuBus {
  readonly ram = new Uint8Array(0x800);
  readonly ppu = new PpuStub();
  readonly apu = new ApuFrame();
  readonly pads = new Controllers();
  mapper: Mapper | null = null;
  sink: InterruptSink | null = null;
  lastBus = 0; // the value left on the data bus, for open-bus reads
  /** CPU cycles elapsed, DMA included. The one parity source: OAM DMA now, DMC DMA and the APU later. */
  cycles = 0;

  /** True when the *next* cycle is a "get" cycle (even), false for a "put" cycle (odd). Which parity is
   * really get depends on power-up alignment; this is the project's one convention.
   * src: docs/hardware/nes/memory-map.md §4 ("513 + (cpuCycle & 1)"), https://www.nesdev.org/wiki/DMA */
  isGetCycle(): boolean {
    return (this.cycles & 1) === GET_PARITY;
  }

  /** First part of a CPU cycle, before the bus access: the clock, PPU_DOTS_BEFORE dots and the APU. */
  private tickBefore(): void {
    this.cycles++;
    this.ppu.tick(PPU_DOTS_BEFORE);
    this.apu.tick();
  }

  /** Rest of the cycle, after the access: the remaining dots, then the lines the CPU will poll. */
  private tickAfter(): void {
    this.ppu.tick(DOTS_PER_CPU_CYCLE - PPU_DOTS_BEFORE);
    this.syncLines();
  }

  /** A whole cycle with no CPU access (DMA halt/alignment). */
  private tick(): void {
    this.tickBefore();
    this.tickAfter();
  }

  private syncLines(): void {
    if (!this.sink) return;
    if (this.ppu.nmiEdge) { this.ppu.nmiEdge = false; this.sink.nmi(); }
    this.sink.irq(this.apu.irqFlag || (this.mapper?.irqLine() ?? false));
  }

  read(addr: number): number {
    this.tickBefore();
    const v = this.access(addr);
    this.tickAfter();
    return v;
  }

  write(addr: number, v: number): void {
    const index = this.cycles; // the cycle number of this write, for the $4017 parity
    this.tickBefore();
    this.lastBus = v;
    if (addr < 0x2000) this.ram[addr & 0x7ff] = v;
    else if (addr < 0x4000) this.ppu.writeReg(addr, v);
    else if (addr < 0x4020) this.ioWrite(addr, v, index);
    else this.mapper?.cpuWrite(addr, v);
    this.tickAfter();
  }

  /** The read itself, without a cycle: used by `read` and by the DMA's source fetches. */
  private access(addr: number): number {
    let v: number;
    if (addr < 0x2000) v = this.ram[addr & 0x7ff];
    else if (addr < 0x4000) v = this.ppu.readReg(addr);
    else if (addr < 0x4020) {
      if (addr === 0x4015) return (this.apu.readStatus() & 0xdf) | (this.lastBus & 0x20); // the CPU's own bus: lastBus untouched
      if (addr === 0x4016 || addr === 0x4017) v = (this.lastBus & 0xe0) | this.pads.read((addr & 1) as 0 | 1); // bits 7-5 open bus
      else v = this.lastBus;
    } else {
      const m = this.mapper ? this.mapper.cpuRead(addr) : -1;
      v = m < 0 ? this.lastBus : m;
    }
    this.lastBus = v;
    return v;
  }

  private ioWrite(addr: number, v: number, index: number): void {
    if (addr === 0x4014) this.oamDma(v);
    else if (addr === 0x4016) this.pads.write(v);
    else this.apu.write(addr, v, (index & 1) === GET_PARITY); // $4000-$4013, $4015, $4017; the rest of the APU arrives in Task 8
  }

  /** $4014: halt, an alignment cycle if the copy would otherwise start on a put cycle, then 256 x (read, write
   * $2004). The copy always starts on a get cycle, so a write on an even cycle costs 513 and on an odd one 514.
   * src: docs/hardware/nes/memory-map.md §4, https://www.nesdev.org/wiki/DMA#OAM_DMA */
  private oamDma(page: number): void {
    this.tick(); // halt
    if (!this.isGetCycle()) this.tick(); // alignment (same as index being odd)
    const base = page << 8;
    for (let i = 0; i < 256; i++) {
      this.tickBefore();
      const byte = this.access(base | i);
      this.tickAfter();
      this.tickBefore();
      this.ppu.writeReg(0x2004, byte);
      this.tickAfter();
    }
  }

  /** Side-effect-free read for debuggers and test harnesses (no cycle, no bus update). */
  peek(addr: number): number {
    if (addr < 0x2000) return this.ram[addr & 0x7ff];
    if (addr < 0x4020) return 0;
    const m = this.mapper ? this.mapper.cpuRead(addr) : -1;
    return m < 0 ? 0 : m;
  }

  powerOn(): void {
    this.ram.fill(0);
    this.lastBus = 0;
    this.cycles = 0;
    this.ppu.powerOn();
    this.apu.reset();
  }

  serialize(): Uint8Array {
    const out = new Uint8Array(0x800 + 9);
    out.set(this.ram);
    new DataView(out.buffer).setFloat64(0x800, this.cycles, true);
    out[0x808] = this.lastBus;
    return out;
  }

  deserialize(d: Uint8Array): void {
    if (d.length !== 0x800 + 9) throw new Error(`Bus state must be ${0x800 + 9} bytes, got ${d.length}`);
    this.ram.set(d.subarray(0, 0x800));
    this.cycles = new DataView(d.buffer, d.byteOffset).getFloat64(0x800, true);
    this.lastBus = d[0x808];
  }
}
