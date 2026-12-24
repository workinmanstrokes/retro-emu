// Interrupt entry, reset and save states: the parts SingleStepTests don't cover.
// Timing edge cases (hijacking, exact poll points) are checked by blargg's
// cpu_interrupts in Task 5.
import { beforeEach, expect, test } from 'vitest';
import { Cpu6502, type CpuBus } from '../../src/nes/cpu6502';

class LoggingBus implements CpuBus {
  ram = new Uint8Array(0x10000);
  log: [number, number, 'read' | 'write'][] = [];
  read(addr: number): number {
    this.log.push([addr, this.ram[addr], 'read']);
    return this.ram[addr];
  }
  write(addr: number, v: number): void {
    this.ram[addr] = v;
    this.log.push([addr, v, 'write']);
  }
}

const NOP = 0xea, CLI = 0x58, RTI = 0x40;
let bus: LoggingBus;
let cpu: Cpu6502;

beforeEach(() => {
  bus = new LoggingBus();
  bus.ram.set([0x00, 0x90], 0xfffa); // NMI -> $9000
  bus.ram.set([0x00, 0x80], 0xfffc); // reset -> $8000
  bus.ram.set([0x00, 0xa0], 0xfffe); // IRQ/BRK -> $A000
  bus.ram.fill(NOP, 0x8000, 0x8010);
  bus.ram.fill(NOP, 0x9000, 0x9010);
  bus.ram.fill(NOP, 0xa000, 0xa010);
  cpu = new Cpu6502(bus);
  cpu.reset();
  bus.log = [];
});

test('reset takes 7 cycles, writes nothing, drops S by 3, sets I and loads $FFFC', () => {
  const fresh = new Cpu6502(bus);
  fresh.reset();
  expect(bus.log.length).toBe(7);
  expect(bus.log.every(([, , kind]) => kind === 'read')).toBe(true);
  expect(bus.log.slice(5).map(([addr]) => addr)).toEqual([0xfffc, 0xfffd]);
  expect({ pc: fresh.pc, s: fresh.s, p: fresh.p, cycles: fresh.cycles }).toEqual({ pc: 0x8000, s: 0xfd, p: 0x24, cycles: 7 });
});

test('NMI: taken after the current instruction, 7 cycles, B=0 pushed, I set, vector $FFFA', () => {
  cpu.p = 0x20; // I clear (NMI ignores I anyway)
  cpu.nmi();
  expect(cpu.step()).toBe(2); // the NOP in flight finishes first
  bus.log = [];
  expect(cpu.step()).toBe(7);
  expect(bus.log).toEqual([
    [0x8001, NOP, 'read'], [0x8001, NOP, 'read'],
    [0x01fd, 0x80, 'write'], [0x01fc, 0x01, 'write'], [0x01fb, 0x20, 'write'],
    [0xfffa, 0x00, 'read'], [0xfffb, 0x90, 'read'],
  ]);
  expect({ pc: cpu.pc, s: cpu.s, p: cpu.p }).toEqual({ pc: 0x9000, s: 0xfa, p: 0x24 });
  // Edge-triggered: one edge, one NMI. The handler runs on.
  expect(cpu.step()).toBe(2);
  expect(cpu.pc).toBe(0x9001);
});

test('an NMI raised during an instruction\'s last cycle waits one more instruction', () => {
  // src: https://www.nesdev.org/wiki/CPU_interrupts#Detecting_an_interrupt (polled at the second-to-last cycle)
  const read = bus.read.bind(bus);
  let fired = false;
  bus.read = (addr) => {
    const v = read(addr);
    if (addr === 0x8001 && !fired) { fired = true; cpu.nmi(); } // NOP's cycle 2 = its last cycle
    return v;
  };
  expect(cpu.step()).toBe(2); // NOP at $8000; NMI arrives on its last cycle
  expect(cpu.step()).toBe(2); // so the NOP at $8001 still runs
  expect(cpu.step()).toBe(7);
  expect(cpu.pc).toBe(0x9000);
});

test('IRQ: ignored while I is set, then taken via $FFFE with B=0 and I set', () => {
  cpu.irq(true); // p = $24 after reset: I set
  cpu.step();
  cpu.step();
  expect(cpu.pc).toBe(0x8002);
  cpu.p = 0x20 | 0x01; // clear I by hand, keep C to see it pushed
  cpu.step(); // NOP polls the line
  bus.log = [];
  expect(cpu.step()).toBe(7);
  expect(bus.log.slice(2, 5)).toEqual([[0x01fd, 0x80, 'write'], [0x01fc, 0x03, 'write'], [0x01fb, 0x21, 'write']]);
  expect(bus.log.slice(5).map(([addr]) => addr)).toEqual([0xfffe, 0xffff]);
  expect({ pc: cpu.pc, p: cpu.p }).toEqual({ pc: 0xa000, p: 0x25 });
  // I is now set, so the still-asserted line does not re-enter the handler.
  cpu.step();
  expect(cpu.pc).toBe(0xa001);
});

test('IRQ is level-triggered: RTI with the line still low re-enters at once', () => {
  bus.ram[0xa000] = RTI;
  cpu.p = 0x20;
  cpu.irq(true);
  cpu.step(); // NOP
  cpu.step(); // IRQ entry
  expect(cpu.pc).toBe(0xa000);
  cpu.step(); // RTI restores I clear before polling
  expect(cpu.pc).toBe(0x8001);
  expect(cpu.step()).toBe(7);
  expect(cpu.pc).toBe(0xa000);
});

test('CLI lets exactly one more instruction run before a pending IRQ', () => {
  bus.ram[0x8000] = CLI;
  cpu.irq(true);
  cpu.step(); // CLI
  expect(cpu.step()).toBe(2); // the next NOP still runs
  expect(cpu.step()).toBe(7);
  expect(cpu.pc).toBe(0xa000);
});

test('serialize/deserialize round-trips registers, cycles and a pending NMI', () => {
  cpu.a = 0x12; cpu.x = 0x34; cpu.y = 0x56; cpu.p = 0xe5;
  cpu.nmi();
  cpu.step();
  const saved = cpu.serialize();
  const other = new Cpu6502(bus);
  other.deserialize(saved);
  expect(other.serialize()).toEqual(saved);
  expect({ a: other.a, x: other.x, y: other.y, p: other.p, pc: other.pc, cycles: other.cycles })
    .toEqual({ a: 0x12, x: 0x34, y: 0x56, p: 0xe5, pc: 0x8001, cycles: cpu.cycles });
  expect(other.step()).toBe(7); // the NMI survived the round trip
  expect(other.pc).toBe(0x9000);
  expect(() => other.deserialize(new Uint8Array(3))).toThrow('CPU state must be 16 bytes');
});
