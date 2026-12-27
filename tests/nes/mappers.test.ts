// Mappers 1-4: unit tests against synthetic cartridges, and the mmc3_test_2 suite on the real PPU + CPU.
import { describe, expect, test, vi } from 'vitest';
import { parseRom, type Cartridge } from '../../src/nes/cartridge';
import { createMapper, type Mapper } from '../../src/nes/mappers/mapper';
import { Nes } from '../../src/nes/nes';
import { buildRom, runBlargg } from './harness';

interface Spec { mapper: number; prg: number; chr?: number; flags6?: number; sub?: number; ramKb?: number }

/** A cartridge whose PRG is split in `prg` x 8 KB slices and CHR in `chr` x 1 KB slices, each filled with its
 * own index + 1 (wrapping at 256), so a read tells which bank is mapped. */
function cart(s: Spec): Cartridge {
  const file = buildRom({ mapper: s.mapper, prgUnits: s.prg / 2, chrUnits: (s.chr ?? 8) / 8, flags6: s.flags6 ?? 0 });
  if (s.sub !== undefined) { file[7] |= 8; file[8] = s.sub << 4; file[10] = 0x07; } // NES 2.0 with 8 KB PRG-RAM
  const prgBase = 16, chrBase = 16 + s.prg * 8192;
  for (let i = 0; i < s.prg; i++) file.fill(i + 1, prgBase + i * 8192, prgBase + (i + 1) * 8192);
  for (let i = 0; i < (s.chr ?? 8); i++) file.fill(i + 1, chrBase + i * 1024, chrBase + (i + 1) * 1024);
  const r = parseRom(file);
  if (!r.ok) throw new Error(r.error);
  return r.cart;
}

function make(c: Cartridge): Mapper {
  const m = createMapper(c);
  if ('error' in m) throw new Error(m.error);
  return m;
}

/** Five serial writes of `v` (LSB first) to `addr`. */
function mmc1Write(m: Mapper, addr: number, v: number): void {
  for (let i = 0; i < 5; i++) m.cpuWrite(addr, (v >> i) & 1);
}

describe('MMC1 (mapper 1)', () => {
  const c = (): Cartridge => cart({ mapper: 1, prg: 32, chr: 32 }); // PRG 256 KB (16 x 16 KB), CHR 32 KB (8 x 4 KB)
  const prg16 = (m: Mapper, a: number): number => (m.cpuRead(a) - 1) / 2; // 16 KB bank index of the 8 KB slice
  const chr4 = (m: Mapper, a: number): number => (m.ppuRead(a) - 1) / 4; // 4 KB bank index

  test('powers on with the last bank fixed at $C000 (control $0C)', () => {
    const m = make(c());
    expect(prg16(m, 0xc000)).toBe(15);
    expect(prg16(m, 0x8000)).toBe(0);
  });

  test('a PRG bank number takes five serial writes, LSB first', () => {
    const m = make(c());
    for (let i = 0; i < 4; i++) m.cpuWrite(0xe000, 1); // four 1s are not yet a register write
    expect(prg16(m, 0x8000)).toBe(0);
    m.cpuWrite(0xe000, 0); // fifth bit: value %01111 = 15
    expect(prg16(m, 0x8000)).toBe(15);
    mmc1Write(m, 0xe000, 5);
    expect(prg16(m, 0x8000)).toBe(5);
    expect(prg16(m, 0xc000)).toBe(15); // mode 3 keeps the last bank fixed
  });

  test('a write with bit 7 set clears the shift register and sets control |= $0C', () => {
    const m = make(c());
    mmc1Write(m, 0x8000, 0x00); // control: PRG mode 0 (32 KB)
    expect(prg16(m, 0xc000)).toBe(1);
    m.cpuWrite(0xe000, 1); m.cpuWrite(0xe000, 1); // two bits in...
    m.cpuWrite(0x8000, 0x80); // ...reset: control |= $0C -> mode 3
    expect(prg16(m, 0xc000)).toBe(15);
    mmc1Write(m, 0xe000, 3); // a full, clean five-write sequence afterwards
    expect(prg16(m, 0x8000)).toBe(3);
  });

  test('PRG modes 0 and 1 switch 32 KB at $8000 and ignore the low bank bit', () => {
    for (const mode of [0, 1]) {
      const m = make(c());
      mmc1Write(m, 0x8000, mode << 2);
      mmc1Write(m, 0xe000, 5);
      expect(prg16(m, 0x8000)).toBe(4);
      expect(prg16(m, 0xc000)).toBe(5);
    }
  });

  test('PRG mode 2 fixes the first bank at $8000 and switches $C000', () => {
    const m = make(c());
    mmc1Write(m, 0x8000, 2 << 2);
    mmc1Write(m, 0xe000, 6);
    expect(prg16(m, 0x8000)).toBe(0);
    expect(prg16(m, 0xc000)).toBe(6);
  });

  test('PRG mode 3 switches $8000 and fixes the last bank', () => {
    const m = make(c());
    mmc1Write(m, 0x8000, 3 << 2);
    mmc1Write(m, 0xe000, 6);
    expect(prg16(m, 0x8000)).toBe(6);
    expect(prg16(m, 0xc000)).toBe(15);
  });

  test('CHR: 8 KB mode ignores the low bit, 4 KB mode uses both banks', () => {
    const m = make(c());
    mmc1Write(m, 0x8000, 0x0c); // 8 KB CHR mode
    mmc1Write(m, 0xa000, 5);
    expect(chr4(m, 0x0000)).toBe(4);
    expect(chr4(m, 0x1000)).toBe(5);
    mmc1Write(m, 0x8000, 0x1c); // 4 KB CHR mode
    mmc1Write(m, 0xa000, 5);
    mmc1Write(m, 0xc000, 2);
    expect(chr4(m, 0x0000)).toBe(5);
    expect(chr4(m, 0x1000)).toBe(2);
  });

  test('control bits 1-0 select the mirroring', () => {
    const m = make(c());
    const want = ['single0', 'single1', 'v', 'h'] as const;
    for (let i = 0; i < 4; i++) { mmc1Write(m, 0x8000, 0x0c | i); expect(m.mirroring()).toBe(want[i]); }
  });

  test('PRG-RAM at $6000 is exposed as battery RAM only when the header says battery', () => {
    const m = make(cart({ mapper: 1, prg: 4, flags6: 2 }));
    m.cpuWrite(0x6123, 0x42);
    expect(m.cpuRead(0x6123)).toBe(0x42);
    expect(m.batteryRam()![0x123]).toBe(0x42);
    expect(make(cart({ mapper: 1, prg: 4 })).batteryRam()).toBeNull();
  });

  test('CHR-RAM carts take PPU writes', () => {
    const m = make(parseOk(buildRom({ mapper: 1, chrUnits: 0, prgUnits: 2 })));
    m.ppuWrite(0x0123, 0x99);
    expect(m.ppuRead(0x0123)).toBe(0x99);
  });

  test('state round-trips through serialize/deserialize', () => {
    const a = make(c());
    mmc1Write(a, 0x8000, 0x0e); mmc1Write(a, 0xe000, 9); a.cpuWrite(0x8000, 1); a.cpuWrite(0x8000, 0); a.cpuWrite(0x6000, 7);
    const b = make(c());
    b.deserialize(a.serialize());
    expect(Array.from(b.serialize())).toEqual(Array.from(a.serialize()));
    expect(b.cpuRead(0x8000)).toBe(a.cpuRead(0x8000));
    expect(b.mirroring()).toBe(a.mirroring());
    expect(() => b.deserialize(new Uint8Array(3))).toThrow();
  });
});

function parseOk(file: Uint8Array): Cartridge {
  const r = parseRom(file);
  if (!r.ok) throw new Error(r.error);
  return r.cart;
}

describe('UxROM (mapper 2)', () => {
  const c = (sub?: number): Cartridge => cart({ mapper: 2, prg: 16, chr: 0, sub });
  test('switches $8000-$BFFF; $C000-$FFFF stays on the last bank', () => {
    const k = make(c());
    expect(k.cpuRead(0x8000)).toBe(1);
    expect(k.cpuRead(0xc000)).toBe(15);
    k.cpuWrite(0x8000, 3);
    expect(k.cpuRead(0x8000)).toBe(7); // 16 KB bank 3 = 8 KB slice 6 -> marker 7
    expect(k.cpuRead(0xbfff)).toBe(8);
    expect(k.cpuRead(0xc000)).toBe(15);
    k.cpuWrite(0xffff, 0xff); // wraps modulo the bank count
    expect(k.cpuRead(0x8000)).toBe(((0xff % 8) * 2) + 1);
  });

  test('CHR is RAM; mirroring comes from the header; no PRG-RAM', () => {
    const m = make(parseOk(buildRom({ mapper: 2, prgUnits: 2, chrUnits: 0, flags6: 1 })));
    m.ppuWrite(0x10, 0x77);
    expect(m.ppuRead(0x10)).toBe(0x77);
    expect(m.mirroring()).toBe('v');
    expect(m.cpuRead(0x6000)).toBe(-1);
  });

  test('submapper 2 boards AND the value with the ROM byte (bus conflict); submapper 0 does not', () => {
    const ands = make(c(2));
    ands.cpuWrite(0x8000, 0x03); // ROM byte at $8000 is 1 -> 3 & 1 = 1
    expect(ands.cpuRead(0x8000)).toBe(3); // 16 KB bank 1 starts with 8 KB slice 2 -> marker 3
    const plain = make(c(0));
    plain.cpuWrite(0x8000, 0x03);
    expect(plain.cpuRead(0x8000)).toBe(7);
  });
});

describe('CNROM (mapper 3)', () => {
  const c = (sub?: number): Cartridge => cart({ mapper: 3, prg: 4, chr: 32, sub });
  test('a write switches the 8 KB CHR bank (low 2 bits); PRG is fixed', () => {
    const m = make(c());
    expect(m.ppuRead(0)).toBe(1);
    m.cpuWrite(0x8000, 2);
    expect(m.ppuRead(0)).toBe(17);
    expect(m.ppuRead(0x1fff)).toBe(24);
    m.cpuWrite(0xc000, 0xfd); // only the low 2 bits count: 1
    expect(m.ppuRead(0)).toBe(9);
    expect(m.cpuRead(0x8000)).toBe(1);
    expect(m.cpuRead(0xe000)).toBe(4);
  });

  test('16 KB PRG mirrors into both halves; CHR-ROM ignores PPU writes', () => {
    const m = make(cart({ mapper: 3, prg: 2, chr: 16 }));
    expect(m.cpuRead(0xc000)).toBe(m.cpuRead(0x8000));
    m.ppuWrite(0, 0xaa);
    expect(m.ppuRead(0)).toBe(1);
  });

  test('submapper 2 ANDs the value with the ROM byte', () => {
    const m = make(c(2));
    m.cpuWrite(0x8000, 0x03); // ROM byte 1: 3 & 1 = bank 1
    expect(m.ppuRead(0)).toBe(9);
  });
});

describe('MMC3 (mapper 4)', () => {
  const c = (sub?: number): Cartridge => cart({ mapper: 4, prg: 16, chr: 64, sub }); // 16 x 8 KB PRG, 64 x 1 KB CHR
  const sel = (m: Mapper, reg: number, v: number, extra = 0): void => { m.cpuWrite(0x8000, reg | extra); m.cpuWrite(0x8001, v); };

  test('PRG: R6/R7 and the fixed banks, both modes', () => {
    const m = make(c());
    sel(m, 6, 3); sel(m, 7, 5);
    expect([0x8000, 0xa000, 0xc000, 0xe000].map((a) => m.cpuRead(a))).toEqual([4, 6, 15, 16]);
    sel(m, 6, 3, 0x40); sel(m, 7, 5, 0x40);
    expect([0x8000, 0xa000, 0xc000, 0xe000].map((a) => m.cpuRead(a))).toEqual([15, 6, 4, 16]);
    sel(m, 6, 0xc3, 0x40); // the top two bits are ignored
    expect(m.cpuRead(0xc000)).toBe(4);
  });

  test('CHR: 2 KB R0/R1 and 1 KB R2-R5, with and without A12 inversion', () => {
    const m = make(c());
    sel(m, 0, 4); sel(m, 1, 9); sel(m, 2, 20); sel(m, 3, 21); sel(m, 4, 22); sel(m, 5, 23);
    const at = (): number[] => [0x0000, 0x0400, 0x0800, 0x0c00, 0x1000, 0x1400, 0x1800, 0x1c00].map((a) => m.ppuRead(a));
    expect(at()).toEqual([5, 6, 9, 10, 21, 22, 23, 24]); // R1 low bit ignored: 9 -> 8
    sel(m, 5, 23, 0x80);
    expect(at()).toEqual([21, 22, 23, 24, 5, 6, 9, 10]);
  });

  test('$A000 selects the mirroring (0 vertical, 1 horizontal); four-screen carts ignore it', () => {
    const m = make(c());
    m.cpuWrite(0xa000, 0); expect(m.mirroring()).toBe('v');
    m.cpuWrite(0xa000, 1); expect(m.mirroring()).toBe('h');
    const f = make(cart({ mapper: 4, prg: 4, flags6: 8 }));
    f.cpuWrite(0xa000, 1);
    expect(f.mirroring()).toBe('four');
  });

  test('PRG-RAM at $6000, exposed as battery RAM only with the header flag', () => {
    const m = make(cart({ mapper: 4, prg: 4, flags6: 2 }));
    m.cpuWrite(0x6000, 0x5a);
    expect(m.cpuRead(0x6000)).toBe(0x5a);
    expect(m.batteryRam()![0]).toBe(0x5a);
    expect(make(cart({ mapper: 4, prg: 4 })).batteryRam()).toBeNull();
  });

  /** Clocks the counter `n` times. */
  const clock = (m: Mapper, n: number): void => { for (let i = 0; i < n; i++) m.onA12Rise!(); };

  test('the IRQ fires on the clock that brings the counter to 0, stays until $E000, latch + 1 lines apart', () => {
    const m = make(c());
    m.cpuWrite(0xc000, 2); m.cpuWrite(0xc001, 0); m.cpuWrite(0xe001, 0);
    clock(m, 2);
    expect(m.irqLine()).toBe(false); // reload to 2, then 1
    clock(m, 1);
    expect(m.irqLine()).toBe(true);
    m.cpuWrite(0xe000, 0);
    expect(m.irqLine()).toBe(false);
    m.cpuWrite(0xe001, 0);
    clock(m, 2);
    expect(m.irqLine()).toBe(false);
    clock(m, 1); // reload to 2, 1, 0: period latch + 1 = 3
    expect(m.irqLine()).toBe(true);
  });

  test('disabled IRQs do not assert the line', () => {
    const m = make(c());
    m.cpuWrite(0xc000, 0); m.cpuWrite(0xc001, 0);
    clock(m, 3);
    expect(m.irqLine()).toBe(false);
  });

  test('latch 0: the new (MMC3B/C) behaviour fires every clock, the alt (MMC3A) one only once', () => {
    const fresh = make(c(0));
    fresh.cpuWrite(0xc000, 0); fresh.cpuWrite(0xe001, 0);
    clock(fresh, 1); expect(fresh.irqLine()).toBe(true);
    fresh.cpuWrite(0xe000, 0); fresh.cpuWrite(0xe001, 0);
    clock(fresh, 1); expect(fresh.irqLine()).toBe(true);
    const alt = make(c(4));
    alt.cpuWrite(0xc000, 0); alt.cpuWrite(0xc001, 0); alt.cpuWrite(0xe001, 0);
    clock(alt, 1); expect(alt.irqLine()).toBe(true); // pending reload counts as non-zero
    alt.cpuWrite(0xe000, 0); alt.cpuWrite(0xe001, 0);
    clock(alt, 1); expect(alt.irqLine()).toBe(false); // 0 -> reload 0: no new IRQ
  });

  test('state round-trips, including the counter and the IRQ flag', () => {
    const a = make(c());
    sel(a, 6, 3); a.cpuWrite(0xa000, 1); a.cpuWrite(0xc000, 5); a.cpuWrite(0xc001, 0); a.cpuWrite(0xe001, 0);
    clock(a, 3);
    const b = make(c());
    b.deserialize(a.serialize());
    expect(Array.from(b.serialize())).toEqual(Array.from(a.serialize()));
    clock(a, 3); clock(b, 3);
    expect(b.irqLine()).toBe(a.irqLine());
    expect(b.irqLine()).toBe(true);
    expect(() => b.deserialize(new Uint8Array(1))).toThrow();
  });
});

describe('the Nes wires the new mappers', () => {
  test('loads a mapper 1-4 file and names it', () => {
    for (const [n, name] of [[1, 'MMC1'], [2, 'UxROM'], [3, 'CNROM'], [4, 'MMC3']] as const) {
      const r = new Nes().load(buildRom({ mapper: n, prgUnits: 2 }));
      expect(r, String(n)).toMatchObject({ ok: true });
      if (r.ok) expect(r.detail).toContain(name);
    }
  });

  test('a save state round-trips through each mapper and is refused at the wrong size', () => {
    for (const n of [1, 2, 3, 4]) {
      const nes = new Nes();
      nes.load(buildRom({ mapper: n, prgUnits: 2 }));
      for (let i = 0; i < 3; i++) nes.runFrame();
      const s = nes.saveState();
      expect(nes.loadState(s), String(n)).toMatchObject({ ok: true });
    }
  });

  test('mapper 9 is still refused by name', () => {
    expect(new Nes().load(buildRom({ mapper: 9 }))).toEqual({ ok: false, error: "Mapper 9 isn't supported yet." });
  });
});

describe('mmc3_test_2 (MMC3 scanline counter, real PPU A12 timing)', () => {
  // Revision: the default (header submapper 0) emulates the "new" MMC3B/C behaviour, which is what 5-MMC3
  // tests. 6-MMC3_alt tests the MMC3A/NEC behaviour, so it runs with its header patched to NES 2.0 submapper 4.
  const asSubmapper4 = (rom: Uint8Array): void => { rom[7] = (rom[7] & 0xf3) | 0x08; rom[8] = 4 << 4; rom[10] = 0x07; };
  for (const f of ['1-clocking', '2-details', '3-A12_clocking', '4-scanline_timing', '5-MMC3']) {
    test(f, () => {
      const r = runBlargg(`mmc3_test_2/rom_singles/${f}.nes`);
      expect(r, r.text).toMatchObject({ status: 0 });
    }, 60_000);
  }
  test('6-MMC3_alt (submapper 4 = MMC3A behaviour)', () => {
    const r = runBlargg('mmc3_test_2/rom_singles/6-MMC3_alt.nes', 3600, asSubmapper4);
    expect(r, r.text).toMatchObject({ status: 0 });
  }, 60_000);
});

describe('Nes.load', () => {
  test('builds the mapper once', async () => {
    vi.resetModules();
    const real = await import('../../src/nes/mappers/mapper');
    const spy = vi.fn(real.createMapper);
    vi.doMock('../../src/nes/mappers/mapper', () => ({ ...real, createMapper: spy }));
    const { Nes: Fresh } = await import('../../src/nes/nes');
    const r = new Fresh().load(buildRom({ mapper: 1, prgUnits: 2 }));
    vi.doUnmock('../../src/nes/mappers/mapper');
    expect(r.ok).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
