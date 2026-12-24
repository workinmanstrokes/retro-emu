// Runs the CPU against SingleStepTests/65x02 nes6502 vectors: for every opcode
// except the skips below, 10,000 random single-instruction cases checking final
// registers, RAM, the exact bus access sequence (dummy reads and writes
// included) and step()'s returned cycle count.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Cpu6502, type CpuBus } from '../../src/nes/cpu6502';
import { OPCODES } from '../../src/nes/cpu-tables';

const DIR = join(__dirname, '..', 'roms', 'cache', 'SingleStepTests-65x02', 'nes6502', 'v1');

type Access = [number, number, 'read' | 'write'];
interface State { pc: number; s: number; a: number; x: number; y: number; p: number; ram: [number, number][] }
interface Case { name: string; initial: State; final: State; cycles: Access[] }

class LoggingBus implements CpuBus {
  ram = new Uint8Array(0x10000);
  log: Access[] = [];
  read(addr: number): number {
    const v = this.ram[addr];
    this.log.push([addr, v, 'read']);
    return v;
  }
  write(addr: number, v: number): void {
    this.ram[addr] = v;
    this.log.push([addr, v, 'write']);
  }
}

// Not emulated, so not tested:
// - JAM/KIL/STP: these halt the CPU until reset.
//   src: https://www.nesdev.org/wiki/CPU_unofficial_opcodes (opcode matrix)
// - the unstable XAA (8B), SHA/AHX (93, 9F) and TAS/SHS (9B): their results depend on analog effects and
//   differ between chips. They are emulated (blargg's instr_timing times them) with one fixed choice of the
//   unstable bits, so their vectors are not compared. (SHY 9C and SHX 9E do match the vectors.)
//   src: https://www.nesdev.org/wiki/CPU_unofficial_opcodes, docs/hardware/nes/cpu-6502.md §6
const JAM = [0x02, 0x12, 0x22, 0x32, 0x42, 0x52, 0x62, 0x72, 0x92, 0xb2, 0xd2, 0xf2];
// - LXA (AB) is emulated with magic $FF, which is what blargg's instr_test-v5 expects; the vectors use $EE.
const UNSTABLE = [0x8b, 0x93, 0x9f, 0x9b];
const EMULATED_NOT_VECTORED = [0xab];
const SKIPPED = new Set([...JAM, ...UNSTABLE]);
const TESTED = Array.from({ length: 256 }, (_, i) => i).filter((op) => !SKIPPED.has(op) && !EMULATED_NOT_VECTORED.includes(op));

const hex = (n: number) => n.toString(16).padStart(2, '0');

test('the opcode table marks exactly the 151 official opcodes', () => {
  expect(OPCODES.filter((o) => o?.official).length).toBe(151);
});

test('every opcode is defined except the JAM ones', () => {
  const undefinedOps = OPCODES.map((o, i) => (o ? -1 : i)).filter((i) => i >= 0);
  expect(undefinedOps.map(hex)).toEqual([...JAM].sort((a, b) => a - b).map(hex));
});

describe('SingleStepTests nes6502', () => {
  for (const opcode of TESTED) {
    const file = join(DIR, `${hex(opcode)}.json`);
    const missing = !existsSync(file);
    const name = `${hex(opcode)} ${OPCODES[opcode]?.mnemonic ?? '(undefined)'}` + (missing ? ' (cache missing: run npm run fetch-roms)' : '');
    test.skipIf(missing)(name, () => {
      const cases: Case[] = JSON.parse(readFileSync(file, 'utf8'));
      const bus = new LoggingBus();
      const cpu = new Cpu6502(bus);
      let failures = 0;
      let first: { name: string; actual: unknown; expected: unknown } | undefined;
      for (const t of cases) {
        const i = t.initial;
        for (const [addr, v] of i.ram) bus.ram[addr] = v;
        cpu.pc = i.pc; cpu.s = i.s; cpu.a = i.a; cpu.x = i.x; cpu.y = i.y; cpu.p = i.p;
        bus.log = [];
        const taken = cpu.step();
        const f = t.final;
        const actual = {
          regs: { pc: cpu.pc, s: cpu.s, a: cpu.a, x: cpu.x, y: cpu.y, p: cpu.p },
          ram: f.ram.map(([addr]) => [addr, bus.ram[addr]]),
          cycles: bus.log,
          returned: taken,
        };
        const expected = { regs: { pc: f.pc, s: f.s, a: f.a, x: f.x, y: f.y, p: f.p }, ram: f.ram, cycles: t.cycles, returned: t.cycles.length };
        // Compare cheaply per case; hand only the first mismatch to expect() for a readable diff.
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          failures++;
          first ??= { name: t.name, actual, expected };
        }
        for (const [addr] of i.ram) bus.ram[addr] = 0;
        for (const [addr] of bus.log) bus.ram[addr] = 0;
      }
      if (first) expect({ case: first.name, failures, ...(first.actual as object) }).toEqual({ case: first.name, failures: 0, ...(first.expected as object) });
    }, 60_000);
  }
});
