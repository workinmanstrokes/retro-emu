// nestest in automation mode: start at $C000 and compare every instruction's
// trace line with Nintendulator's nestest.log, PPU column included (scanline,
// dot: the real PPU ticked 3 dots per CPU cycle). At the end nestest leaves its
// error codes in $02/$03 (0 = all passed). src: https://www.qmtpro.com/~nes/misc/nestest.txt
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { REGIONS } from '../../src/core/region';
import { parseRom } from '../../src/nes/cartridge';
import { Cpu6502, type CpuBus } from '../../src/nes/cpu6502';
import { Nrom } from '../../src/nes/mappers/nrom';
import { Ppu } from '../../src/nes/ppu/ppu';
import { traceLine } from '../../src/nes/trace';

const DIR = join(__dirname, '..', 'roms', 'cache', 'nes-test-roms', 'other');
const ROM = join(DIR, 'nestest.nes');
const LOG = join(DIR, 'nestest.log');
const missing = !existsSync(ROM) || !existsSync(LOG);

/** 2 KiB RAM mirrored to $1FFF, 16 KiB NROM PRG mirrored over $8000-$FFFF.
 * Anything else reads $FF: nestest only stores to $4004-$4007/$4015, and
 * Nintendulator logged those as `= FF`. `peek` has no side effects, so the
 * trace reads through it; `read`/`write` are CPU cycles and tick the PPU
 * 3 dots each. src: https://www.nesdev.org/wiki/CPU_memory_map, https://www.nesdev.org/wiki/NROM,
 * https://www.nesdev.org/wiki/Cycle_reference_chart (3 PPU dots per CPU cycle) */
class NromBus implements CpuBus {
  ram = new Uint8Array(0x800);
  constructor(private readonly prg: Uint8Array, readonly ppu: Ppu) {}
  peek = (addr: number): number => {
    if (addr < 0x2000) return this.ram[addr & 0x7ff];
    if (addr >= 0x8000) return this.prg[addr & 0x3fff];
    return 0xff;
  };
  private clock(): void { for (let i = 0; i < DOTS; i++) this.ppu.tick(); }
  read(addr: number): number { this.clock(); return this.peek(addr); }
  write(addr: number, v: number): void {
    this.clock();
    if (addr < 0x2000) this.ram[addr & 0x7ff] = v;
  }
}

const DOTS = REGIONS.ntsc.cpuDivider / REGIONS.ntsc.ppuDivider;

test.skipIf(missing)('nestest matches nestest.log for all 8,991 instructions' + (missing ? ' (cache missing: run npm run fetch-roms)' : ''), () => {
  const rom = readFileSync(ROM);
  // iNES: 16-byte header, then PRG. src: https://www.nesdev.org/wiki/INES
  const prg = new Uint8Array(rom.subarray(16, 16 + 0x4000));
  const expected = readFileSync(LOG, 'utf8').split(/\r?\n/).filter((l) => l.length > 0);
  expect(expected.length).toBe(8991);

  const parsed = parseRom(new Uint8Array(rom));
  if (!parsed.ok) throw new Error(parsed.error);
  const ppu = new Ppu(new Nrom(parsed.cart), REGIONS.ntsc, () => {});
  const bus = new NromBus(prg, ppu);
  const cpu = new Cpu6502(bus);
  cpu.pc = 0xc000; cpu.p = 0x24; cpu.s = 0xfd; cpu.cycles = 7; // the log's reset state
  for (let i = 0; i < 7 * DOTS; i++) ppu.tick(); // the 7 reset cycles: the log starts at PPU 0, 21

  for (let i = 0; i < expected.length; i++) {
    const line = traceLine(cpu, bus.peek, ppu);
    if (line !== expected[i]) expect({ line: i + 1, trace: line }).toEqual({ line: i + 1, trace: expected[i] });
    cpu.step();
  }
  expect(bus.ram[0x02]).toBe(0);
  expect(bus.ram[0x03]).toBe(0);
});
