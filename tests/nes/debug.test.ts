// The NES's Debug implementation: breakpoints that stop runFrame, single steps, disassembly, trace, memory
// spaces, video and sound views. Debug reads never change emulation (no $2002/$4015 side effects).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Nes } from '../../src/nes/nes';
import { PALETTE_ABGR } from '../../src/nes/ppu/palette';
import { traceLine } from '../../src/nes/trace';
import { buildRom, ROM_DIR, loadTestRom } from './harness';

const hasNestest = existsSync(join(ROM_DIR, 'other', 'nestest.nes'));
const nestest = (): Nes => {
  const nes = new Nes();
  const r = nes.load(loadTestRom(join('other', 'nestest.nes')));
  if (!r.ok) throw new Error(r.error);
  nes.cpu.pc = 0xc000; // nestest's automation entry point
  return nes;
};
const dbgOf = (nes: Nes) => nes.debug;

/** A small program at $8000 (the reset vector): two writes to $02, a read of $02, then a loop. */
const PROGRAM = [
  0xa9, 0x01, //       8000 LDA #$01
  0x85, 0x02, //       8002 STA $02
  0xa9, 0x02, //       8004 LDA #$02
  0x85, 0x02, //       8006 STA $02
  0xa5, 0x02, //       8008 LDA $02
  0xe7, 0x47, //       800A ISB $47 (unofficial)
  0x4c, 0x0c, 0x80, // 800C JMP $800C
];
const program = (): Nes => {
  const nes = new Nes();
  const r = nes.load(buildRom({ prg: PROGRAM }));
  if (!r.ok) throw new Error(r.error);
  return nes;
};
/** Runs the reset sequence's worth of instructions to the first opcode at $8000. */
const at8000 = (): Nes => { const n = program(); expect(n.cpu.pc).toBe(0x8000); return n; };

describe('nestest', () => {
  test.skipIf(!hasNestest)('an exec breakpoint at $C5F5 stops runFrame with pc === $C5F5', () => {
    const nes = nestest();
    const d = dbgOf(nes);
    d.setBreakpoints([{ kind: 'exec', value: 0xc5f5 }]);
    nes.runFrame();
    expect(nes.cpu.pc).toBe(0xc5f5);
    expect(d.hitBreakpoint()).toBe(true);
    expect(d.lastBreak()).toEqual({ kind: 'exec', value: 0xc5f5 });
    expect(nes.ppu.frameReady).toBe(false); // stopped early, not at the frame's end
  });

  test.skipIf(!hasNestest)('running again from a stopped breakpoint carries on instead of stopping at once', () => {
    const nes = nestest();
    const d = dbgOf(nes);
    d.setBreakpoints([{ kind: 'exec', value: 0xc5f5 }]);
    nes.runFrame();
    nes.runFrame();
    expect(d.hitBreakpoint()).toBe(false);
    expect(nes.cpu.pc).not.toBe(0xc5f5);
    expect(nes.cpu.cycles).toBeGreaterThan(1000); // it ran on (nestest ends by running off its own end into a JAM, hence no frame check)
  });

  test.skipIf(!hasNestest)('step() advances exactly one instruction', () => {
    const nes = nestest();
    const before = nes.cpu.cycles;
    dbgOf(nes).step();
    expect(nes.cpu.pc).toBe(0xc5f5); // JMP $C5F5 is the only instruction run
    expect(nes.cpu.cycles - before).toBe(3);
  });

  test.skipIf(!hasNestest)("disassemble('cpu', $C000, 1) gives JMP $C5F5", () => {
    const rows = dbgOf(nestest()).disassemble('cpu', 0xc000, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ addr: 0xc000, bytes: [0x4c, 0xf5, 0xc5], text: 'JMP $C5F5' });
  });

  test.skipIf(!hasNestest)('trace(true) records exactly the lines traceLine produces, run by step()', () => {
    const nes = nestest();
    const d = dbgOf(nes);
    const peek = (a: number): number => nes.peek(a);
    d.trace(true);
    const expected: string[] = [];
    for (let i = 0; i < 40; i++) { expected.push(traceLine(nes.cpu, peek, nes.ppu)); d.step(); }
    expect(d.traceLines()).toEqual(expected);
  });

  test.skipIf(!hasNestest)('trace(true) over runFrame records the same lines and is capped', () => {
    const nes = nestest();
    const d = dbgOf(nes);
    d.trace(true);
    const first = traceLine(nes.cpu, (a) => nes.peek(a), nes.ppu);
    nes.runFrame();
    const lines = d.traceLines();
    expect(lines.length).toBeGreaterThan(100);
    expect(lines.length).toBeLessThanOrEqual(2000); // the newest 2000
    d.trace(false);
    expect(d.tracing()).toBe(false);
    d.trace(true);
    expect(d.traceLines()).toEqual([]); // turning it on starts a fresh log
    expect(first.startsWith('C000')).toBe(true);
  });
});

describe('breakpoints', () => {
  test('a write breakpoint on $0002 stops after the first write, not the second', () => {
    const nes = at8000();
    const d = dbgOf(nes);
    d.setBreakpoints([{ kind: 'write', value: 0x0002 }]);
    nes.runFrame();
    expect(d.hitBreakpoint()).toBe(true);
    expect(d.lastBreak()).toEqual({ kind: 'write', value: 0x0002 });
    expect(nes.peek(0x0002)).toBe(0x01);
    expect(nes.cpu.pc).toBe(0x8004); // the writing instruction finished
  });

  test('a read breakpoint on $0002 ignores the writes and stops on the LDA $02', () => {
    const nes = at8000();
    const d = dbgOf(nes);
    d.setBreakpoints([{ kind: 'read', value: 0x0002 }]);
    nes.runFrame();
    expect(d.hitBreakpoint()).toBe(true);
    expect(nes.cpu.pc).toBe(0x800a);
    expect(nes.cpu.a).toBe(0x02);
  });

  test('a scanline breakpoint stops once on that line, and again only the next frame', () => {
    const nes = at8000();
    const d = dbgOf(nes);
    d.setBreakpoints([{ kind: 'scanline', value: 100 }]);
    nes.runFrame();
    expect(d.hitBreakpoint()).toBe(true);
    expect(nes.ppu.line).toBe(100);
    nes.runFrame(); // carries on to the end of the frame
    expect(d.hitBreakpoint()).toBe(false);
    nes.runFrame(); // the next frame passes line 100 again
    expect(d.hitBreakpoint()).toBe(true);
    expect(nes.ppu.line).toBe(100);
  });

  test('clearing the breakpoints returns to the plain path and nothing is left watching', () => {
    const nes = at8000();
    const d = dbgOf(nes);
    expect(d.active()).toBe(false);
    d.setBreakpoints([{ kind: 'write', value: 2 }, { kind: 'exec', value: 0x8008 }]);
    d.trace(true);
    expect(d.active()).toBe(true);
    d.setBreakpoints([]);
    d.trace(false);
    expect(d.active()).toBe(false);
    nes.runFrame();
    expect(d.hitBreakpoint()).toBe(false);
    expect(nes.ppu.frameReady).toBe(true);
  });

  test('watching changes nothing about the emulation: same state after frames with breakpoints and trace on', () => {
    const plain = at8000();
    const watched = at8000();
    const d = dbgOf(watched);
    d.setBreakpoints([{ kind: 'exec', value: 0x1234 }, { kind: 'read', value: 0x0555 }, { kind: 'write', value: 0x0556 }, { kind: 'scanline', value: 300 }]);
    d.trace(true);
    for (let i = 0; i < 4; i++) { plain.runFrame(); watched.runFrame(); }
    expect(d.hitBreakpoint()).toBe(false);
    expect(watched.saveState()).toEqual(plain.saveState());
  });

  test('a program that crashes the CPU is reported through halted(), not thrown, while debugging', () => {
    const nes = new Nes();
    nes.load(buildRom({ prg: [0x02] })); // JAM
    const d = dbgOf(nes);
    d.setBreakpoints([{ kind: 'exec', value: 0x9999 }]);
    nes.runFrame();
    expect(nes.halted()?.opcode).toBe(0x02);
  });

  test('stepFrame() runs to the end of a frame', () => {
    const nes = at8000();
    dbgOf(nes).stepFrame();
    expect(nes.ppu.frameReady).toBe(true);
  });
});

describe('disassembly and CPU view', () => {
  test('unofficial opcodes are named as the trace names them and flagged', () => {
    const rows = dbgOf(at8000()).disassemble('cpu', 0x800a, 2);
    expect(rows[0]).toMatchObject({ addr: 0x800a, text: 'ISB $47', unofficial: true });
    expect(rows[1]).toMatchObject({ addr: 0x800c, text: 'JMP $800C' });
    expect(rows[1].unofficial).toBeUndefined();
  });

  test('cpus() reports the registers, the flags as letters and the cycle count', () => {
    const nes = at8000();
    nes.cpu.a = 0x12; nes.cpu.x = 0x34; nes.cpu.y = 0x56; nes.cpu.p = 0xa5;
    const [cpu] = dbgOf(nes).cpus();
    expect(cpu.name).toBe('6502');
    expect(cpu.regs).toMatchObject({ A: 0x12, X: 0x34, Y: 0x56, PC: 0x8000, SP: nes.cpu.s, P: 0xa5 });
    expect(cpu.flags).toBe('Nv-bdIzC'); // set flags are upper case: N, I and C here
    expect(cpu.cycles).toBe(nes.cpu.cycles);
  });
});

describe('memory spaces', () => {
  test('the spaces are cpu, ppu, oam, palette and prg-ram', () => {
    expect(dbgOf(program()).memorySpaces()).toEqual(['cpu', 'ppu', 'oam', 'palette', 'prg-ram']);
  });

  test('writeMemory(cpu, $0300) is read back, and RAM mirrors', () => {
    const nes = program();
    const d = dbgOf(nes);
    d.writeMemory('cpu', 0x0300, new Uint8Array([0x42, 0x43]));
    expect([...d.readMemory('cpu', 0x0300, 2)]).toEqual([0x42, 0x43]);
    expect(d.readMemory('cpu', 0x0b00, 1)[0]).toBe(0x42); // $0B00 mirrors $0300
    expect(nes.peek(0x0301)).toBe(0x43);
  });

  test('reading every register in the I/O range changes nothing (no $2002 or $4015 side effects)', () => {
    const nes = at8000();
    while (nes.ppu.line < 245) nes.cpu.step(); // inside vblank: the $2002 flag is set
    const d = dbgOf(nes);
    const before = [nes.ppu.serialize(), nes.bus.apu.serialize(), nes.bus.pads.serialize(), nes.bus.serialize()];
    const lastBus = nes.bus.lastBus;
    d.readMemory('cpu', 0x2000, 0x2020);
    d.readMemory('ppu', 0, 0x4000);
    d.readMemory('oam', 0, 256);
    expect([nes.ppu.serialize(), nes.bus.apu.serialize(), nes.bus.pads.serialize(), nes.bus.serialize()]).toEqual(before);
    expect(nes.bus.lastBus).toBe(lastBus);
  });

  test('oam reads the sprite table itself, not $2004, so rendering does not hide it', () => {
    const nes = at8000();
    nes.ppu.cpuWrite(1, 0x18); // background and sprites on: $2004 would read $FF while sprites are evaluated
    while (nes.ppu.line < 100) nes.cpu.step();
    const d = dbgOf(nes);
    d.writeMemory('oam', 8, new Uint8Array([0x10, 0x20, 0x03, 0x40]));
    expect([...d.readMemory('oam', 8, 4)]).toEqual([0x10, 0x20, 0x03, 0x40]);
    expect([...nes.ppu.oam.subarray(8, 12)]).toEqual([0x10, 0x20, 0x03, 0x40]);
  });

  test('palette and ppu spaces round-trip; $3F10 aliases $3F00', () => {
    const nes = program();
    const d = dbgOf(nes);
    d.writeMemory('palette', 0, new Uint8Array([0x0f, 0x16, 0x2a, 0x30]));
    expect([...d.readMemory('palette', 0, 4)]).toEqual([0x0f, 0x16, 0x2a, 0x30]);
    d.writeMemory('ppu', 0x2005, new Uint8Array([0x99]));
    expect(d.readMemory('ppu', 0x2005, 1)[0]).toBe(0x99);
    expect(nes.peekPpu(0x2005)).toBe(0x99);
    d.writeMemory('ppu', 0x3f10, new Uint8Array([0x21]));
    expect(d.readMemory('palette', 0, 1)[0]).toBe(0x21);
  });

  test('prg-ram is the $6000-$7FFF window of the cartridge', () => {
    const nes = new Nes();
    nes.load(buildRom({ flags6: 2 })); // battery flag: 8 KB of PRG-RAM
    const d = dbgOf(nes);
    d.writeMemory('prg-ram', 0x10, new Uint8Array([0x5a]));
    expect(d.readMemory('prg-ram', 0x10, 1)[0]).toBe(0x5a);
    expect(nes.peek(0x6010)).toBe(0x5a);
  });
});

describe('video views', () => {
  /** CHR-RAM, so tiles can be drawn: tile 0 row 0 is colour 3 at x=0 only (table 0) and at x=1 only (table 1). */
  const withTiles = (): Nes => {
    const nes = new Nes();
    expect(nes.load(buildRom({ chrUnits: 0, prg: PROGRAM })).ok).toBe(true);
    const d = nes.debug;
    d.writeMemory('palette', 0, new Uint8Array([0x0f, 0x16, 0x2a, 0x30])); // background palette 0
    d.writeMemory('palette', 0x10, new Uint8Array([0x0f, 0x01, 0x02, 0x03])); // sprite palette 0
    d.writeMemory('ppu', 0x0000, new Uint8Array([0x80])); d.writeMemory('ppu', 0x0008, new Uint8Array([0x80]));
    d.writeMemory('ppu', 0x1000, new Uint8Array([0x40])); d.writeMemory('ppu', 0x1008, new Uint8Array([0x40]));
    return nes;
  };

  test('patterns are two 128x128 tables side by side, drawn with background palette 0', () => {
    const f = dbgOf(withTiles()).video().patterns;
    expect([f.width, f.height]).toEqual([256, 128]);
    expect(f.pixels[0]).toBe(PALETTE_ABGR[0x30]); // table 0, tile 0, x=0
    expect(f.pixels[1]).toBe(PALETTE_ABGR[0x0f]);
    expect(f.pixels[128]).toBe(PALETTE_ABGR[0x0f]); // table 1 starts at x = 128
    expect(f.pixels[129]).toBe(PALETTE_ABGR[0x30]);
  });

  test('nametables are 512x480 and use the tiles and attributes the PPU would', () => {
    const nes = withTiles();
    const d = dbgOf(nes);
    const f = d.video().nametables;
    expect([f.width, f.height]).toEqual([512, 480]);
    expect(f.pixels[0]).toBe(PALETTE_ABGR[0x30]); // tile 0 everywhere
    expect(f.pixels[1]).toBe(PALETTE_ABGR[0x0f]);
    d.writeMemory('ppu', 0x23c0, new Uint8Array([0x01])); // attribute: top-left 2x2 tiles use palette 1
    d.writeMemory('palette', 4, new Uint8Array([0x0f, 0x11, 0x12, 0x13]));
    expect(d.video().nametables.pixels[0]).toBe(PALETTE_ABGR[0x13]);
  });

  test('sprites are the 64 OAM entries as an 8x8 grid, read from OAM with flips applied', () => {
    const d = dbgOf(withTiles());
    d.writeMemory('oam', 0, new Uint8Array([10, 0, 0x00, 20])); // sprite 0, plain
    d.writeMemory('oam', 4, new Uint8Array([10, 0, 0x40, 20])); // sprite 1, flipped horizontally
    const f = d.video().sprites;
    expect([f.width, f.height]).toEqual([64, 64]);
    expect(f.pixels[0]).toBe(PALETTE_ABGR[0x03]); // colour 3 of sprite palette 0 at x=0
    expect(f.pixels[7]).toBe(PALETTE_ABGR[0x0f]);
    expect(f.pixels[8 + 7]).toBe(PALETTE_ABGR[0x03]); // flipped: the pixel moves to x=7
    expect(f.pixels[8 + 0]).toBe(PALETTE_ABGR[0x0f]);
  });

  test('palette is the 32 entries as a 16x2 grid', () => {
    const f = dbgOf(withTiles()).video().palette;
    expect([f.width, f.height]).toEqual([16, 2]);
    expect(f.pixels[3]).toBe(PALETTE_ABGR[0x30]);
    expect(f.pixels[16 + 1]).toBe(PALETTE_ABGR[0x01]);
  });

  test('building the views leaves the emulator state untouched', () => {
    const nes = withTiles();
    const before = nes.saveState();
    dbgOf(nes).video();
    expect(nes.saveState()).toEqual(before);
  });
});

describe('sound views', () => {
  test('one entry per channel, with the registers the game wrote and a short waveform', () => {
    const nes = program();
    const w = (a: number, v: number): void => nes.bus.write(a, v);
    w(0x4015, 0x0f);
    w(0x4000, 0xbf); // pulse 1: duty 2, constant volume 15
    w(0x4002, 0xfd); w(0x4003, 0x00); // period $0FD, length index 0
    w(0x4008, 0xff); w(0x400a, 0x40); w(0x400b, 0x08); // triangle
    w(0x400e, 0x05); w(0x400f, 0x08); // noise period index 5
    const before = nes.bus.apu.serialize();
    const ch = dbgOf(nes).audio();
    expect(nes.bus.apu.serialize()).toEqual(before);
    expect(ch.map((c) => c.name)).toEqual(['pulse1', 'pulse2', 'triangle', 'noise', 'dmc']);
    const p1 = ch[0];
    expect(p1.state).toMatchObject({ period: 0xfd, volume: 15, duty: 2, enabled: 1 });
    expect(p1.state.length).toBeGreaterThan(0);
    expect(p1.state.hz).toBeCloseTo(1789773 / (16 * (0xfd + 1)), 0);
    expect(p1.wave.length).toBe(32);
    expect(Math.max(...p1.wave)).toBeCloseTo(1, 5); // full volume
    expect(ch[2].state.period).toBe(0x40);
    expect(ch[2].wave.length).toBe(32);
    expect(ch[3].state.period).toBeGreaterThan(0);
    expect(ch[1].state.enabled).toBe(1);
    expect(ch[4].wave.length).toBeGreaterThan(0);
  });
});
