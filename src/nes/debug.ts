// The NES's `Debug`: breakpoints, single steps, disassembly, an instruction trace, memory spaces and the video and
// sound views for the debug panel.
//
// Cost when idle: none. `Nes.runFrame` asks `active()` once per frame and takes its plain loop unless a breakpoint
// or the trace is on. Read/write breakpoints work by putting a `WatchBus` between the CPU and the machine only while
// one is set, so the normal bus is never touched. Nothing here reads a register with a side effect: memory goes
// through `peek` accessors, never $2002/$2004/$2007/$4015/$4016.
// src: docs/hardware/nes/memory-map.md §1 (the CPU map), §3 (PPU map); see debug-video.ts for the picture views.
import type { BreakKind, CpuView, Debug, DisasmRow, Frame } from '../core/core';
import type { ChannelView } from './apu/common';
import { VideoViews } from './debug-video';
import { disassemble } from './disasm6502';
import type { Nes } from './nes';
import type { CpuBus } from './cpu6502';
import { traceLine } from './trace';

const TRACE_LINES = 2000; // the newest lines are kept
const READ = 1, WRITE = 2;
const SPACES = ['cpu', 'ppu', 'oam', 'palette', 'prg-ram'];
const PRG_RAM_BASE = 0x6000, PRG_RAM_SIZE = 0x2000; // src: memory-map.md §1 ($6000-$7FFF)

interface Stop { kind: BreakKind; value: number }

/** Reports CPU reads and writes of watched addresses; everything is passed on unchanged. */
class WatchBus implements CpuBus {
  constructor(private readonly inner: CpuBus, private readonly map: Uint8Array, private readonly trip: (kind: 'read' | 'write', addr: number) => void) {}
  read(addr: number): number {
    if (this.map[addr] & READ) this.trip('read', addr);
    return this.inner.read(addr);
  }
  write(addr: number, v: number): void {
    if (this.map[addr] & WRITE) this.trip('write', addr);
    this.inner.write(addr, v);
  }
}

/** `NZ`-style flag letters: capital when set, lower case when clear; bit 5 is always shown as `-`. */
export function flagLetters(p: number): string {
  return 'nv-bdizc'.split('').map((ch, i) => (i === 2 ? '-' : p & (0x80 >> i) ? ch.toUpperCase() : ch)).join('');
}

export class NesDebug implements Debug {
  private exec = new Uint8Array(0); // 64 KB flag table once an exec breakpoint exists
  private watch = new Uint8Array(0); // READ | WRITE per address
  private lines: number[] = [];
  private realBus: CpuBus | null = null;
  private hit: Stop | null = null;
  private tripped: Stop | null = null; // first watched access of the instruction being run
  private skipExec = -1; // the exec breakpoint we stopped on: step off it instead of stopping again
  private prevLine = -1;
  private on = false;
  private log: string[] = [];
  private logHead = 0;
  private readonly views: VideoViews;
  private readonly scratch = new Float32Array(2048);
  private readonly peek = (a: number): number => this.nes.bus.peek(a);

  constructor(private readonly nes: Nes) {
    this.views = new VideoViews(nes.ppu);
  }

  /** True while a breakpoint or the trace needs the slower, instruction-by-instruction loop. */
  active(): boolean {
    return this.on || this.lines.length > 0 || this.exec.length > 0 || this.watch.length > 0;
  }

  /** The debugging version of `Nes.runFrame`'s loop: stops early at a breakpoint, records the trace. */
  runFrame(): void {
    const { cpu, ppu } = this.nes;
    this.hit = null;
    this.tripped = null;
    let pc = 0;
    try {
      while (!ppu.frameReady) {
        pc = cpu.pc;
        if (this.lines.length > 0 && ppu.line !== this.prevLine) {
          this.prevLine = ppu.line;
          if (this.lines.includes(ppu.line)) { this.hit = { kind: 'scanline', value: ppu.line }; return; }
        }
        if (this.exec[pc] === 1 && pc !== this.skipExec) { this.hit = { kind: 'exec', value: pc }; this.skipExec = pc; return; }
        this.skipExec = -1;
        if (this.on) this.record();
        cpu.step();
        if (this.tripped) { this.hit = this.tripped; this.tripped = null; return; }
      }
    } catch (e) {
      this.nes.stop(e, pc);
    }
  }

  step(): void {
    if (!this.nes.canRun()) return;
    const { cpu } = this.nes;
    const pc = cpu.pc;
    this.hit = this.tripped = null;
    this.skipExec = -1;
    try {
      if (this.on) this.record();
      cpu.step();
    } catch (e) {
      this.nes.stop(e, pc);
    }
    this.hit = this.tripped;
    this.tripped = null;
    this.discardAudio();
  }

  stepFrame(): void {
    this.nes.runFrame();
    this.discardAudio();
  }

  /** Stepping happens while the game is paused: the sound it makes is of no use and must not pile up. */
  private discardAudio(): void {
    const apu = this.nes.bus.apu;
    while (apu.drain(this.scratch) === this.scratch.length) { /* keep emptying */ }
  }

  // ---- breakpoints ---------------------------------------------------------------------------------

  setBreakpoints(bps: { kind: BreakKind; value: number }[]): void {
    const exec = bps.filter((b) => b.kind === 'exec'), mem = bps.filter((b) => b.kind === 'read' || b.kind === 'write');
    this.exec = exec.length ? new Uint8Array(0x10000) : new Uint8Array(0);
    for (const b of exec) this.exec[b.value & 0xffff] = 1;
    this.watch = mem.length ? new Uint8Array(0x10000) : new Uint8Array(0);
    for (const b of mem) this.watch[b.value & 0xffff] |= b.kind === 'read' ? READ : WRITE;
    this.lines = bps.filter((b) => b.kind === 'scanline').map((b) => b.value);
    this.prevLine = -1;
    this.hit = this.tripped = null;
    const cpu = this.nes.cpu;
    if (mem.length > 0) { // watch through a bus that reports; the original is kept to put back
      const old = cpu.swapBus(new WatchBus(this.nes.bus, this.watch, (kind, value) => { this.tripped ??= { kind, value }; }));
      this.realBus ??= old;
    } else if (this.realBus) {
      cpu.swapBus(this.realBus);
      this.realBus = null;
    }
  }

  hitBreakpoint(): boolean { return this.hit !== null; }
  lastBreak(): Stop | null { return this.hit; }

  // ---- trace ---------------------------------------------------------------------------------------

  trace(on: boolean): void {
    this.on = on;
    if (on) { this.log = []; this.logHead = 0; }
  }

  tracing(): boolean { return this.on; }

  private record(): void {
    const line = traceLine(this.nes.cpu, this.peek, this.nes.ppu);
    if (this.log.length < TRACE_LINES) this.log.push(line);
    else { this.log[this.logHead] = line; this.logHead = (this.logHead + 1) % TRACE_LINES; }
  }

  /** Oldest first. */
  traceLines(): string[] {
    return this.log.slice(this.logHead).concat(this.log.slice(0, this.logHead));
  }

  // ---- CPU and code --------------------------------------------------------------------------------

  cpus(): CpuView[] {
    const c = this.nes.cpu;
    return [{ name: '6502', regs: { A: c.a, X: c.x, Y: c.y, SP: c.s, PC: c.pc, P: c.p }, flags: flagLetters(c.p), cycles: c.cycles }];
  }

  disassemble(cpu: string, addr: number, count: number): DisasmRow[] {
    if (cpu !== 'cpu' && cpu !== '6502') return [];
    const rows: DisasmRow[] = [];
    let a = addr & 0xffff;
    for (let i = 0; i < count; i++) {
      const d = disassemble(this.peek, a);
      rows.push(d.unofficial ? { addr: a, bytes: d.bytes, text: d.text, unofficial: true } : { addr: a, bytes: d.bytes, text: d.text });
      a = (a + d.len) & 0xffff;
    }
    return rows;
  }

  // ---- memory --------------------------------------------------------------------------------------

  memorySpaces(): string[] { return SPACES.slice(); }

  readMemory(space: string, addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    const { bus, ppu } = this.nes;
    for (let i = 0; i < len; i++) {
      const a = addr + i;
      switch (space) {
        case 'cpu': out[i] = bus.peek(a & 0xffff); break; // I/O registers read as 0: they have side effects
        case 'ppu': out[i] = ppu.peek(a & 0x3fff); break;
        case 'oam': out[i] = ppu.oam[a & 0xff]; break; // the table itself, never $2004
        case 'palette': out[i] = ppu.peek(0x3f00 | (a & 0x1f)); break;
        case 'prg-ram': out[i] = Math.max(0, bus.mapper?.cpuRead(PRG_RAM_BASE + (a % PRG_RAM_SIZE)) ?? 0); break;
      }
    }
    return out;
  }

  /** Writes a debugger edit. In `cpu`, RAM and cartridge space are written; the I/O registers ($2000-$401F) are
   * skipped because a write there is an action, not an edit. Writing cartridge space can flip bank registers. */
  writeMemory(space: string, addr: number, bytes: Uint8Array): void {
    const { bus, ppu } = this.nes;
    for (let i = 0; i < bytes.length; i++) {
      const a = addr + i, v = bytes[i];
      switch (space) {
        case 'cpu': {
          const c = a & 0xffff;
          if (c < 0x2000) bus.ram[c & 0x7ff] = v;
          else if (c >= 0x4020) bus.mapper?.cpuWrite(c, v);
          break;
        }
        case 'ppu': ppu.poke(a & 0x3fff, v); break;
        case 'oam': ppu.oam[a & 0xff] = v; break;
        case 'palette': ppu.poke(0x3f00 | (a & 0x1f), v); break;
        case 'prg-ram': bus.mapper?.cpuWrite(PRG_RAM_BASE + (a % PRG_RAM_SIZE), v); break;
      }
    }
  }

  // ---- picture and sound ---------------------------------------------------------------------------

  video(): Record<string, Frame> {
    // Getters: a view is only drawn when it is read, so a panel showing one of them doesn't pay for the others.
    const v = this.views;
    return {
      get patterns() { return v.patterns(); },
      get nametables() { return v.nametables(); },
      get sprites() { return v.sprites(); },
      get palette() { return v.palette(); },
    };
  }

  audio(): ChannelView[] { return this.nes.bus.apu.channelViews(); }
}
