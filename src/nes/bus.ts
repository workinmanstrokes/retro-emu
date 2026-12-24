// The CPU's memory map, the cycle clock and OAM DMA. Every CPU bus access is one CPU cycle, and each cycle
// advances the rest of the machine (3 PPU dots, 1 APU tick).
//
// Tick order: per cycle, the clock and APU tick and PPU_DOTS_BEFORE (2) PPU dots run, then the CPU access,
// then the remaining dot, then the NMI/IRQ lines are synced so the CPU's end-of-cycle poll (cpu6502 polls after
// each access) sees them. A $2002 read in the cycle covering dots D..D+2 therefore sees the PPU after dot D+1,
// while an NMI raised on dot D+2 is already polled that same cycle.
// /NMI is sampled as a level at that sync point: a falling edge during the cycle reaches the CPU only if the
// line is still low there. So a $2002 read, or an NMI disable, in the same cycle as the flag set cancels the
// NMI (06-suppression rows 05-06 "V -", 08-nmi_off_timing rows 05-06), and an NMI enable whose cycle ends
// after the pre-render flag clear raises none (07-nmi_on_timing row 05). The PPU itself handles the one
// rule the level can't: a read on the dot before the set stops the flag being set (ppu/ppu.ts).
// The 2/1 split is an empirical CPU/PPU alignment. Swept with the real PPU (Task 6) over ppu_vbl_nmi 01-10
// and cpu_interrupts_v2 1-5, 2 is the only value that passes both suites: 0 and 1 fail ppu_vbl_nmi 05-08
// and 2-nmi_and_brk; 3 fails ppu_vbl_nmi 05-08 and 3-nmi_and_irq. src: docs/hardware/nes/ppu-nmi-timing.md
// src: docs/hardware/nes/memory-map.md §1, §2 (open bus), §4 (OAM DMA); docs/hardware/nes/controllers.md
import { REGIONS } from '../core/region';
import { Apu } from './apu/apu';
import type { CpuBus } from './cpu6502';
import { Controllers } from './controller';
import type { Mapper } from './mappers/mapper';
import { Ppu } from './ppu/ppu';

const DOTS_PER_CPU_CYCLE = REGIONS.ntsc.cpuDivider / REGIONS.ntsc.ppuDivider; // 3

// How many of a cycle's 3 PPU dots run before the CPU's access; the rest run after it, before the CPU polls
// its interrupt lines at the end of the cycle. A $2002 read therefore sees the PPU PPU_DOTS_BEFORE dots into
// the cycle, while an NMI raised in the last dot is already polled this cycle. Found by experiment against
// blargg (see the header): 2 is the only value that passes both cpu_interrupts_v2 and ppu_vbl_nmi.
// src: https://www.nesdev.org/wiki/CPU_interrupts, https://www.nesdev.org/wiki/Cycle_reference_chart
const GET_PARITY = 0; // cycle indexes with this low bit are "get" cycles
const PPU_DOTS_BEFORE = 2;

/** Stands in for a cartridge until one is loaded: open bus everywhere, no CHR. */
const NO_CART: Mapper = {
  cpuRead: () => -1, cpuWrite: () => {}, ppuRead: () => 0, ppuWrite: () => {}, mirroring: () => 'h',
  irqLine: () => false, batteryRam: () => null, serialize: () => new Uint8Array(0), deserialize: () => {},
};

export interface InterruptSink {
  nmi(): void;
  irq(line: boolean): void;
}

export class Bus implements CpuBus {
  readonly ram = new Uint8Array(0x800);
  /** A falling edge on /NMI happened during the current cycle (the PPU's onNmi). */
  private nmiEdge = false;
  readonly ppu = new Ppu(NO_CART, REGIONS.ntsc, () => { this.nmiEdge = true; });
  /** The APU's combined IRQ line (frame counter or DMC), driven by its onIrq callback. */
  private apuIrq = false;
  readonly apu = new Apu(REGIONS.ntsc, (a) => this.access(a), (on) => { this.apuIrq = on; });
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
    for (let i = 0; i < PPU_DOTS_BEFORE; i++) this.ppu.tick();
    this.apu.tick();
  }

  /** Rest of the cycle, after the access: the remaining dots, then the lines the CPU will poll. */
  private tickAfter(): void {
    for (let i = PPU_DOTS_BEFORE; i < DOTS_PER_CPU_CYCLE; i++) this.ppu.tick();
    this.syncLines();
  }

  /** A whole cycle with no CPU access (DMA halt/alignment). */
  private tick(): void {
    this.tickBefore();
    this.tickAfter();
  }

  private syncLines(): void {
    // The CPU samples /NMI once per cycle, here. An edge counts only if the line is still low now: a
    // $2002 read or an NMI disable later in the same cycle pulls it back up before the CPU sees it.
    const edge = this.nmiEdge && this.ppu.nmiAsserted();
    this.nmiEdge = false;
    if (!this.sink) return;
    if (edge) this.sink.nmi();
    this.sink.irq(this.apuIrq || (this.mapper?.irqLine() ?? false));
  }

  read(addr: number): number {
    if (this.apu.dmcDmaPending) this.dmcStall(addr);
    this.tickBefore();
    const v = this.access(addr);
    this.tickAfter();
    return v;
  }

  write(addr: number, v: number): void {
    const get = this.isGetCycle(); // this write's parity, for the $4017 delay
    this.tickBefore();
    this.lastBus = v;
    if (addr < 0x2000) this.ram[addr & 0x7ff] = v;
    else if (addr < 0x4000) this.ppu.cpuWrite(addr, v);
    else if (addr < 0x4020) this.ioWrite(addr, v, get);
    else this.mapper?.cpuWrite(addr, v);
    this.tickAfter();
  }

  /** The read itself, without a cycle: used by `read` and by the DMA's source fetches. */
  private access(addr: number): number {
    let v: number;
    if (addr < 0x2000) v = this.ram[addr & 0x7ff];
    else if (addr < 0x4000) v = this.ppu.cpuRead(addr);
    else if (addr < 0x4020) {
      if (addr === 0x4015) return (this.apu.cpuRead(0x4015) & 0xdf) | (this.lastBus & 0x20); // the CPU's own bus: lastBus untouched
      if (addr === 0x4016 || addr === 0x4017) v = (this.lastBus & 0xe0) | this.pads.read((addr & 1) as 0 | 1); // bits 7-5 open bus
      else v = this.lastBus;
    } else {
      const m = this.mapper ? this.mapper.cpuRead(addr) : -1;
      v = m < 0 ? this.lastBus : m;
    }
    this.lastBus = v;
    return v;
  }

  private ioWrite(addr: number, v: number, get: boolean): void {
    if (addr === 0x4014) this.oamDma(v);
    else if (addr === 0x4016) this.pads.write(v);
    else this.apu.cpuWrite(addr, v, get); // $4000-$4013, $4015, $4017
  }

  /** The DMC's DMA steals the CPU's next read cycle: halt (the read repeats), a dummy cycle, an alignment cycle if
   * the fetch would otherwise land on a put cycle, then the fetch on a get cycle: 3 or 4 cycles. Registers with
   * read side effects see the repeated reads (the controller double-read glitch). It only starts on a read, so a
   * write (or the writes of an interrupt sequence) delays it. The CPU's own read follows.
   * src: docs/hardware/nes/memory-map.md �5, https://www.nesdev.org/wiki/DMA#DMC_DMA */
  private dmcStall(addr: number): void {
    const sideEffects = addr >= 0x2000 && addr < 0x4020;
    for (let i = 0; i < 2 || !this.isGetCycle(); i++) { // halt, dummy, then align
      this.tickBefore();
      if (sideEffects) this.access(addr);
      this.tickAfter();
    }
    this.dmcFetchCycle();
  }

  private dmcFetchCycle(): void {
    this.tickBefore();
    this.apu.dmcFetch();
    this.tickAfter();
  }

  /** $4014: halt, an alignment cycle if the copy would otherwise start on a put cycle, then 256 x (read, write
   * $2004). The copy always starts on a get cycle, so a write on an even cycle costs 513 and on an odd one 514.
   * src: docs/hardware/nes/memory-map.md §4, https://www.nesdev.org/wiki/DMA#OAM_DMA */
  private oamDma(page: number): void {
    this.tick(); // halt
    if (!this.isGetCycle()) this.tick(); // alignment (same as index being odd)
    const base = page << 8;
    for (let i = 0; i < 256; i++) {
      if (this.apu.dmcDmaPending) { // a DMC fetch takes this get cycle; one idle cycle re-aligns: 2 extra in all
        this.dmcFetchCycle();
        this.tick();
      }
      this.tickBefore();
      const byte = this.access(base | i);
      this.tickAfter();
      this.tickBefore();
      this.ppu.cpuWrite(0x2004, byte);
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
    this.nmiEdge = false;
    this.ppu.powerOn();
    this.apuIrq = false;
    this.apu.powerOn();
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
