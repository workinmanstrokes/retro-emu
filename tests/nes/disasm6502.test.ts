// disassemble() on its own (trace.ts shares its operand formatting and is
// checked line by line against nestest.log).
import { expect, test } from 'vitest';
import { Cpu6502 } from '../../src/nes/cpu6502';
import { disassemble } from '../../src/nes/disasm6502';
import { traceLine } from '../../src/nes/trace';

const mem = (bytes: number[], at: number) => (a: number) => (a >= at && a < at + bytes.length ? bytes[a - at] : 0);

test.each([
  [[0xbd, 0x00, 0x02], { len: 3, bytes: [0xbd, 0x00, 0x02], text: 'LDA $0200,X' }],
  [[0xb1, 0x89], { len: 2, bytes: [0xb1, 0x89], text: 'LDA ($89),Y' }],
  [[0x6c, 0xff, 0x02], { len: 3, bytes: [0x6c, 0xff, 0x02], text: 'JMP ($02FF)' }],
  [[0x4a], { len: 1, bytes: [0x4a], text: 'LSR A' }],
  [[0xd0, 0xfe], { len: 2, bytes: [0xd0, 0xfe], text: 'BNE $C000' }],
  [[0xc7, 0x47], { len: 2, bytes: [0xc7, 0x47], text: 'DCP $47', unofficial: true }],
  [[0xe7, 0x47], { len: 2, bytes: [0xe7, 0x47], text: 'ISB $47', unofficial: true }],
  [[0xeb, 0x10], { len: 2, bytes: [0xeb, 0x10], text: 'SBC #$10', unofficial: true }],
  [[0x02], { len: 1, bytes: [0x02], text: '.byte $02' }],
])('%j', (bytes, expected) => {
  expect(disassemble(mem(bytes, 0xc000), 0xc000)).toEqual(expected);
});

// One mnemonic table serves the disassembler, the trace and the debug panel: the trace spells an unofficial opcode
// with a '*' in front of the same name the disassembler gives (ISB, as in nestest.log).
test('trace and disassembler agree on the name and the unofficial flag', () => {
  const read = mem([0xe7, 0x47], 0xc000);
  const cpu = new Cpu6502({ read, write: () => {} });
  cpu.pc = 0xc000;
  const d = disassemble(read, 0xc000);
  expect(d.unofficial).toBe(true);
  expect(traceLine(cpu, read)).toContain('*' + d.text);
});
