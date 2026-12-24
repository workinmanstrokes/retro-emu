// The NES as a `Core`: cartridge + bus + CPU, with the chips attached as later tasks add them.
// src: docs/hardware/nes/README.md (machine overview)
import type { Core, Frame, Halt, LoadResult } from '../core/core';
import { packState, unpackState } from '../core/state';
import { Bus } from './bus';
import { parseRom, type Cartridge } from './cartridge';
import { Cpu6502 } from './cpu6502';
import { NesDebug } from './debug';
import { createMapper, mapperName, type Mapper } from './mappers/mapper';
import { HEIGHT, WIDTH } from './ppu/ppu';


export class Nes implements Core {
  readonly system = 'nes' as const;
  readonly bus = new Bus();
  readonly cpu = new Cpu6502(this.bus);
  readonly ppu = this.bus.ppu;
  /** Breakpoints, stepping, trace and the memory, video and sound views. Costs nothing until a breakpoint or the trace is on. */
  readonly debug: NesDebug = new NesDebug(this);
  /** Set when the CPU hit an undefined opcode; `runFrame` does nothing until the next reset or load. */
  private haltState: Halt | null = null;
  halted(): Halt | null { return this.haltState; }
  private cart: Cartridge | null = null;
  private id = 0;
  private readonly screen: Frame = { width: WIDTH, height: HEIGHT, pixels: this.ppu.framebuffer };

  constructor() {
    this.bus.sink = { nmi: () => this.cpu.nmi(), irq: (line) => this.cpu.irq(line) };
  }

  load(rom: Uint8Array): LoadResult {
    const parsed = parseRom(rom);
    if (!parsed.ok) return parsed;
    const mapper = createMapper(parsed.cart);
    if ('error' in mapper) return { ok: false, error: mapper.error }; // nothing below runs: the old game keeps going
    this.cart = parsed.cart;
    this.id = parsed.cart.romId;
    this.powerCycle(mapper, null);
    const c = parsed.cart;
    const chr = c.chr.length ? `${c.chr.length / 1024} KB CHR` : `${c.chrRamSize / 1024} KB CHR-RAM`;
    const mirror = { h: 'horizontal', v: 'vertical', single0: 'single-screen', single1: 'single-screen', four: 'four-screen' }[c.mirroring];
    return { ok: true, title: 'NES game', detail: `${mapperName(c.mapper)}, ${c.prg.length / 1024} KB PRG, ${chr}, ${mirror} mirroring${c.battery ? ', battery save' : ''}` };
  }

  private attach(mapper: Mapper): void {
    this.bus.mapper = mapper;
    this.ppu.attach(mapper);
  }

  /** Power-on with a fresh cartridge state; `saved` is the battery RAM to carry across (a hard reset). */
  private powerCycle(mapper: Mapper, saved: Uint8Array | null): void {
    this.attach(mapper);
    if (saved) mapper.batteryRam()?.set(saved);
    this.haltState = null;
    this.bus.powerOn();
    Object.assign(this.cpu, { a: 0, x: 0, y: 0, s: 0, p: 0x24, pc: 0, cycles: 0 });
    this.cpu.reset();
  }

  /** Soft reset is the console's reset button (RAM and cartridge RAM survive); hard is power-cycling. */
  reset(hard: boolean): void {
    if (!this.cart) return;
    this.haltState = null;
    if (hard) {
      const fresh = createMapper(this.cart);
      if ('error' in fresh) return;
      this.powerCycle(fresh, this.bus.mapper?.batteryRam()?.slice() ?? null);
      return;
    } else {
      this.ppu.softReset();
      this.bus.apu.softReset();
    }
    this.cpu.reset();
  }

  runFrame(): void {
    if (!this.cart || this.haltState) return;
    this.ppu.frameReady = false;
    if (this.debug.active()) return this.debug.runFrame();
    let pc = 0;
    try {
      while (!this.ppu.frameReady) {
        pc = this.cpu.pc;
        this.cpu.step();
      }
    } catch (e) {
      this.stop(e, pc);
    }
  }

  /** A game is loaded and the CPU hasn't stopped. */
  canRun(): boolean { return !!this.cart && !this.haltState; }

  /** The CPU threw at `pc` (an undefined opcode, or a bug): remember why, so `runFrame` stops until reset. */
  stop(e: unknown, pc: number): void {
    const opcode = this.bus.peek(pc);
    const hex = (n: number, w: number): string => n.toString(16).toUpperCase().padStart(w, '0');
    const undefinedOp = e instanceof Error && /Opcode/.test(e.message);
    this.haltState = {
      pc,
      opcode,
      message: undefinedOp ? `The game crashed the CPU: undefined opcode $${hex(opcode, 2)} at $${hex(pc, 4)}.` : `The emulator stopped: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  frame(): Frame { return this.screen; } // the PPU's framebuffer, drawn in place
  setSampleRate(hz: number): void { this.bus.apu.setSampleRate(hz); }
  drainAudio(out: Float32Array): number { return this.bus.apu.drain(out); }
  setButtons(port: 0 | 1, mask: number): void { this.bus.pads.setButtons(port, mask); }
  romId(): number { return this.id; }
  batteryRam(): Uint8Array | null { return this.bus.mapper?.batteryRam() ?? null; }

  loadBatteryRam(data: Uint8Array): void {
    const ram = this.batteryRam();
    if (ram) ram.set(data.subarray(0, ram.length));
  }

  /** Side-effect-free CPU-space read, for harnesses and the debugger. */
  peek(addr: number): number { return this.bus.peek(addr); }
  /** Side-effect-free PPU-space read. */
  peekPpu(addr: number): number { return this.ppu.peek(addr); }

  // ---- save states: packState framing around length-prefixed chip sections -----------------------

  private sections(): Uint8Array[] {
    return [this.cpu.serialize(), this.bus.serialize(), this.ppu.serialize(), this.bus.apu.serialize(), this.bus.pads.serialize(), this.bus.mapper?.serialize() ?? new Uint8Array(0)];
  }

  saveState(): Uint8Array {
    const parts = this.sections();
    const body = new Uint8Array(parts.reduce((n, p) => n + 4 + p.length, 0));
    const view = new DataView(body.buffer);
    let at = 0;
    for (const p of parts) { view.setUint32(at, p.length, true); body.set(p, at + 4); at += 4 + p.length; }
    return packState('nes', this.id, body);
  }

  loadState(data: Uint8Array): LoadResult {
    if (!this.cart) return { ok: false, error: 'Load a game before loading a save.' };
    const un = unpackState(data, 'nes', this.id);
    if (!un.ok) return un;
    const have = this.sections();
    const view = new DataView(un.body.buffer, un.body.byteOffset, un.body.byteLength);
    const parts: Uint8Array[] = [];
    let at = 0;
    for (const h of have) { // check every section's size before touching the running game
      if (at + 4 > un.body.length || view.getUint32(at, true) !== h.length || at + 4 + h.length > un.body.length) return { ok: false, error: 'This save file is damaged.' };
      parts.push(un.body.subarray(at + 4, at + 4 + h.length));
      at += 4 + h.length;
    }
    if (at !== un.body.length) return { ok: false, error: 'This save file is damaged.' };
    this.cpu.deserialize(parts[0]); this.bus.deserialize(parts[1]); this.ppu.deserialize(parts[2]);
    this.bus.apu.deserialize(parts[3]); this.bus.pads.deserialize(parts[4]); this.bus.mapper?.deserialize(parts[5]);
    this.haltState = null;
    return { ok: true, title: 'NES game', detail: 'State loaded' };
  }
}
