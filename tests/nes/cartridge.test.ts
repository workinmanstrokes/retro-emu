import { describe, expect, test } from 'vitest';
import type { Core } from '../../src/core/core';
import { parseRom } from '../../src/nes/cartridge';
import { Controllers, Button } from '../../src/nes/controller';
import { Nes } from '../../src/nes/nes';
import { REGIONS } from '../../src/core/region';
import { buildRom, headerSaying, romWithMapper, screenText } from './harness';

describe('cartridge parsing', () => {
  test('rejects a file without the iNES magic', () => expect(parseRom(new Uint8Array(32)).ok).toBe(false));

  test('names an unsupported mapper', () => {
    const r = new Nes().load(romWithMapper(9));
    expect(r).toEqual({ ok: false, error: "Mapper 9 isn't supported yet." });
  });

  test('truncated PRG is an error, not a crash', () => {
    const r = new Nes().load(headerSaying(2, 1).slice(0, 100));
    expect(r.ok).toBe(false);
    expect(parseRom(headerSaying(2, 1).slice(0, 100))).toMatchObject({ ok: false, error: expect.stringContaining('cut short') });
  });

  test('a file shorter than a header is an error', () => {
    expect(parseRom(Uint8Array.of(0x4e, 0x45, 0x53, 0x1a)).ok).toBe(false);
  });

  test('reads sizes, mirroring and battery from iNES flags', () => {
    const r = parseRom(buildRom({ prgUnits: 2, chrUnits: 1, flags6: 0x03 }));
    expect(r).toMatchObject({ ok: true, cart: { mapper: 0, mirroring: 'v', battery: true, prgRamSize: 8192, chrRamSize: 0 } });
    if (r.ok) { expect(r.cart.prg.length).toBe(32768); expect(r.cart.chr.length).toBe(8192); }
    expect(parseRom(buildRom({ flags6: 0x08 }))).toMatchObject({ cart: { mirroring: 'four' } });
    expect(parseRom(buildRom({ flags6: 0x00 }))).toMatchObject({ cart: { mirroring: 'h' } });
  });

  test('CHR size 0 means 8 KB of CHR-RAM', () => {
    expect(parseRom(buildRom({ chrUnits: 0 }))).toMatchObject({ cart: { chrRamSize: 8192 } });
  });

  test('skips the trainer and loads it at $7000', () => {
    const rom = buildRom({ trainer: true });
    const nes = new Nes();
    expect(nes.load(rom).ok).toBe(true);
    expect(nes.peek(0x7000)).toBe(0x77);
    expect(nes.peek(0x71ff)).toBe(0x77);
    expect(nes.peek(0x8000)).toBe(0x4c); // PRG starts after the trainer
  });

  test('DiskDude! junk in bytes 7-15 does not corrupt the mapper number', () => {
    const rom = buildRom({ mapper: 0, tail: [...'DiskDude!'].slice(1).map((c) => c.charCodeAt(0)), byte7: 0x44 });
    rom.set([0x44, 0x69, 0x73, 0x6b, 0x44, 0x75, 0x64, 0x65, 0x21], 7);
    expect(parseRom(rom)).toMatchObject({ ok: true, cart: { mapper: 0, nes2: false } });
  });

  test('NES 2.0: 12-bit mapper, submapper, RAM sizes', () => {
    const rom = buildRom({ chrUnits: 0, mapper: 0x24, byte7: 0x08, tail: [0x31, 0, 0x57, 0x07] });
    const r = parseRom(rom);
    expect(r).toMatchObject({ ok: true, cart: { nes2: true, mapper: 0x124, submapper: 3, prgRamSize: (64 << 7) + (64 << 5), chrRamSize: 64 << 7 } });
  });

  test('NES 2.0 exponent-multiplier sizes get a clear message', () => {
    const r = parseRom(buildRom({ byte7: 0x08, tail: [0, 0x0f] }));
    expect(r).toEqual({ ok: false, error: "This ROM uses a size format that isn't supported yet." });
  });

  test('romId ignores the header and trainer', () => {
    const a = parseRom(buildRom({ flags6: 0 }));
    const b = parseRom(buildRom({ flags6: 1, trainer: true }));
    expect(a.ok && b.ok && a.cart.romId === b.cart.romId).toBe(true);
  });
});

describe('controller', () => {
  test('shifts A,B,Select,Start,Up,Down,Left,Right then 1s', () => {
    const c = new Controllers();
    c.setButtons(0, Button.A | Button.Start | Button.Left);
    c.write(1); c.write(0);
    const bits = Array.from({ length: 10 }, () => c.read(0));
    expect(bits).toEqual([1, 0, 0, 1, 0, 0, 1, 0, 1, 1]);
  });

  test('button mask values', () => {
    expect([Button.A, Button.B, Button.Select, Button.Start, Button.Up, Button.Down, Button.Left, Button.Right])
      .toEqual([0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80]);
  });

  test('while the strobe is high a read returns A, live', () => {
    const c = new Controllers();
    c.write(1);
    c.setButtons(1, 0x01);
    expect([c.read(1), c.read(1)]).toEqual([1, 1]);
    c.setButtons(1, 0x00);
    expect(c.read(1)).toBe(0);
  });

  test('port 2 is snapshotted by the same write and read at $4017, with open-bus upper bits', () => {
    const nes = new Nes();
    nes.load(buildRom());
    nes.setButtons(1, 0x01);
    nes.bus.write(0x4016, 1); nes.bus.write(0x4016, 0);
    nes.bus.lastBus = 0x40;
    expect(nes.bus.read(0x4017)).toBe(0x41);
    nes.bus.lastBus = 0x40;
    expect(nes.bus.read(0x4017)).toBe(0x40);
  });
});

describe('bus', () => {
  const loaded = (o = {}): Nes => { const n = new Nes(); expect(n.load(buildRom(o)).ok).toBe(true); return n; };

  test('RAM mirrors every 2 KB up to $1FFF', () => {
    const n = loaded();
    n.bus.write(0x0123, 0xab);
    expect([n.bus.read(0x0923), n.bus.read(0x1123), n.bus.read(0x1923)]).toEqual([0xab, 0xab, 0xab]);
  });

  test('PRG-RAM at $6000 works and NROM-128 mirrors PRG into $C000', () => {
    const n = loaded();
    n.bus.write(0x6000, 0x12);
    expect(n.bus.read(0x6000)).toBe(0x12);
    expect(n.bus.read(0xc000)).toBe(n.bus.read(0x8000));
  });

  test('an unmapped read returns the last bus value', () => {
    const n = loaded();
    n.bus.read(0x8000); // 0x4c
    expect(n.bus.read(0x5000)).toBe(0x4c);
    expect(n.bus.read(0x4018)).toBe(0x4c);
  });

  test('PPU registers mirror every 8 bytes through $3FFF', () => {
    const n = loaded();
    n.bus.write(0x2003, 0x10);
    n.bus.write(0x3ffc, 0x99); // mirror of $2004
    n.bus.write(0x2003, 0x10);
    expect(n.bus.read(0x2004)).toBe(0x99);
  });

  test('OAM DMA copies a page and stalls 513 or 514 cycles by parity', () => {
    for (const odd of [false, true]) {
      const n = loaded();
      for (let i = 0; i < 256; i++) n.bus.write(0x200 + i, i ^ 0x5a);
      n.bus.write(0x2003, 0);
      if (n.bus.cycles % 2 !== (odd ? 1 : 0)) n.bus.read(0);
      const before = n.bus.cycles;
      n.bus.write(0x4014, 0x02);
      expect(n.bus.cycles - before).toBe(1 + (odd ? 514 : 513)); // the write's own cycle plus the stall
      expect(Array.from(n.ppu.oam)).toEqual(Array.from({ length: 256 }, (_, i) => i ^ 0x5a));
    }
  });

  test('the DMA alignment and the bus parity are one source', () => {
    const n = loaded();
    n.bus.read(0);
    expect(n.bus.isGetCycle()).toBe(n.bus.cycles % 2 === 0);
  });
});

describe('PPU timing through the bus', () => {
  test('vblank flag and NMI come at line 241 dot 1, from REGIONS', () => {
    const n = new Nes();
    n.load(buildRom());
    n.bus.write(0x2000, 0x80); // NMI on
    let nmis = 0;
    const real = n.cpu.nmi.bind(n.cpu);
    n.cpu.nmi = () => { nmis++; real(); };
    let guard = 0;
    while (nmis === 0 && guard++ < 100000) n.bus.read(0x8000);
    // the NMI came in the CPU cycle whose 3 dots covered (vblankLine, dot 1)
    expect(n.ppu.line).toBe(REGIONS.ntsc.vblankLine);
    expect(n.ppu.dot).toBeGreaterThanOrEqual(1);
    expect(n.ppu.dot).toBeLessThanOrEqual(3);
    expect(nmis).toBe(1);
    expect(n.bus.read(0x2002) & 0x80).toBe(0x80);
    expect(n.bus.read(0x2002) & 0x80).toBe(0); // reading clears it
  });

  test('screenText reads nametable 0 as ASCII', () => {
    const n = new Nes();
    n.load(buildRom());
    n.bus.write(0x2006, 0x20); n.bus.write(0x2006, 0x01); // row 0, column 1
    for (const c of 'HI') n.bus.write(0x2007, c.charCodeAt(0));
    expect(screenText(n)).toBe(' HI');
  });
});

describe('Nes shell', () => {
  // JAM ($02) at the reset vector
  const jam = (): Uint8Array => buildRom({ prg: [0xea, 0x02] });

  test('the halt is visible through the Core interface', () => {
    const core: Core = new Nes();
    core.load(jam());
    expect(core.halted()).toBeNull();
    core.runFrame();
    expect(core.halted()).toMatchObject({ pc: 0x8001, opcode: 0x02, message: expect.stringContaining('$02') });
  });

  test('an undefined opcode halts the core and is reported, not thrown', () => {
    const n = new Nes();
    expect(n.load(jam()).ok).toBe(true);
    expect(() => n.runFrame()).not.toThrow();
    expect(n.halted()).toMatchObject({ pc: 0x8001, opcode: 0x02 });
    expect(n.halted()?.message).toMatch(/\$02/);
    const cycles = n.cpu.cycles;
    n.runFrame(); // stays stopped
    expect(n.cpu.cycles).toBe(cycles);
    n.reset(false);
    expect(n.halted()).toBeNull();
  });

  test('runFrame advances exactly one PPU frame', () => {
    const n = new Nes();
    n.load(buildRom());
    n.runFrame();
    const c0 = n.bus.cycles;
    n.runFrame();
    const per = (REGIONS.ntsc.scanlines * REGIONS.ntsc.dotsPerLine) / 3;
    expect(n.bus.cycles - c0).toBeGreaterThan(per - 40);
    expect(n.bus.cycles - c0).toBeLessThan(per + 40);
  });

  test('a failed load leaves the running game untouched', () => {
    const n = new Nes();
    n.load(buildRom({ prg: [0xa9, 0x42, 0x85, 0x10, 0x4c, 0x04, 0x80] }));
    n.runFrame();
    expect(n.peek(0x10)).toBe(0x42);
    const id = n.romId();
    expect(n.load(romWithMapper(9)).ok).toBe(false);
    expect(n.romId()).toBe(id);
    n.runFrame();
    expect(n.halted()).toBeNull();
  });

  test('save state round-trips and refuses another game', () => {
    const a = new Nes();
    a.load(buildRom({ prg: [0xe6, 0x10, 0x4c, 0x00, 0x80] })); // INC $10 forever
    a.runFrame();
    const state = a.saveState();
    const at = a.peek(0x10);
    a.runFrame(); a.runFrame();
    expect(a.peek(0x10)).not.toBe(at);
    expect(a.loadState(state).ok).toBe(true);
    expect(a.peek(0x10)).toBe(at);
    const b = new Nes();
    b.load(buildRom({ prg: [0xea, 0xea, 0x4c, 0x00, 0x80] }));
    expect(b.loadState(state)).toEqual({ ok: false, error: 'This save is from a different game.' });
    expect(a.loadState(state.slice(0, state.length - 10)).ok).toBe(false);
  });

  test('battery RAM is exposed only when the header says so', () => {
    const n = new Nes();
    n.load(buildRom({ flags6: 2 }));
    const ram = n.batteryRam();
    expect(ram?.length).toBe(8192);
    n.loadBatteryRam(Uint8Array.of(1, 2, 3));
    expect(n.peek(0x6001)).toBe(2);
    n.load(buildRom());
    expect(n.batteryRam()).toBeNull();
  });

  test('NMI reaches the CPU: a handler runs once per frame', () => {
    // main: enable NMI, spin. handler at $8010: INC $10, RTI.
    const prg = new Array(0x20).fill(0xea);
    prg.splice(0, 10, 0xa9, 0x80, 0x8d, 0x00, 0x20, 0x4c, 0x05, 0x80);
    prg.splice(0x10, 3, 0xe6, 0x10, 0x40);
    const n = new Nes();
    n.load(buildRom({ prg, vectors: { nmi: 0x8010, reset: 0x8000 } }));
    for (let i = 0; i < 5; i++) n.runFrame();
    expect(n.peek(0x10)).toBeGreaterThanOrEqual(4);
    expect(n.peek(0x10)).toBeLessThanOrEqual(5);
  });
});
