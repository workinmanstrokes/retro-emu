// nestest in automation mode: start at $C000 and compare every instruction's
// trace line with Nintendulator's nestest.log. The PPU column is ignored until
// the PPU exists (Task 6). At the end nestest leaves its error codes in $02/$03
// (0 = all passed). src: https://www.qmtpro.com/~nes/misc/nestest.txt
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { Cpu6502, type CpuBus } from '../../src/nes/cpu6502';
import { traceLine } from '../../src/nes/trace';

const DIR = join(__dirname, '..', 'roms', 'cache', 'nes-test-roms', 'other');
const ROM = join(DIR, 'nestest.nes');
const LOG = join(DIR, 'nestest.log');
const missing = !existsSync(ROM) || !existsSync(LOG);

/** 2 KiB RAM mirrored to $1FFF, 16 KiB NROM PRG mirrored over $8000-$FFFF.
 * Anything else reads $FF: nestest only stores to $4004-$4007/$4015, and
 * Nintendulator logged those as `= FF`. Reads have no side effects, so the
 * trace can peek through the same function. src: https://www.nesdev.org/wiki/CPU_memory_map, https://www.nesdev.org/wiki/NROM */
class NromBus implements CpuBus {
  ram = new Uint8Array(0x800);
  constructor(private readonly prg: Uint8Array) {}
  read = (addr: number): number => {
    if (addr < 0x2000) return this.ram[addr & 0x7ff];
    if (addr >= 0x8000) return this.prg[addr & 0x3fff];
    return 0xff;
  };
  write(addr: number, v: number): void {
    if (addr < 0x2000) this.ram[addr & 0x7ff] = v;
  }
}

const withoutPpu = (line: string) => line.replace(/PPU:[ \d]{3},[ \d]{3} /, '');

test.skipIf(missing)('nestest matches nestest.log for all 8,991 instructions' + (missing ? ' (cache missing: run npm run fetch-roms)' : ''), () => {
  const rom = readFileSync(ROM);
  // iNES: 16-byte header, then PRG. src: https://www.nesdev.org/wiki/INES
  const prg = new Uint8Array(rom.subarray(16, 16 + 0x4000));
  const expected = readFileSync(LOG, 'utf8').split(/\r?\n/).filter((l) => l.length > 0);
  expect(expected.length).toBe(8991);

  const bus = new NromBus(prg);
  const cpu = new Cpu6502(bus);
  cpu.pc = 0xc000; cpu.p = 0x24; cpu.s = 0xfd; cpu.cycles = 7; // the log's reset state

  for (let i = 0; i < expected.length; i++) {
    const line = traceLine(cpu, bus.read);
    if (withoutPpu(line) !== withoutPpu(expected[i])) {
      expect({ line: i + 1, trace: withoutPpu(line) }).toEqual({ line: i + 1, trace: withoutPpu(expected[i]) });
    }
    cpu.step();
  }
  expect(bus.ram[0x02]).toBe(0);
  expect(bus.ram[0x03]).toBe(0);
});
