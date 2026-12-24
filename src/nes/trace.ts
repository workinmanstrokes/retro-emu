// One CPU trace line in Nintendulator's nestest.log format, taken before the
// instruction runs:
//   C000  4C F5 C5  JMP $C5F5                       A:00 X:00 Y:00 P:24 SP:FD PPU:  0, 21 CYC:7
// Memory operands are annotated with the effective address and the value there
// (`LDA ($89),Y = 0300 @ 0300 = 89`), unofficial opcodes get a `*`, and the
// names come from DISPLAY_NAME (ISC is spelled ISB), all as in the log. `read` must not have side effects.
// src: tests/roms/cache/nes-test-roms/other/nestest.log (the format itself),
//      https://www.qmtpro.com/~nes/misc/nestest.txt
import type { Cpu6502 } from './cpu6502';
import { DISPLAY_NAME, Mode, OPCODES } from './cpu-tables';
import { modeLength, operandText } from './disasm6502';

const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

/** ` = vv` style annotation of where the operand points, before execution. */
function annotation(mode: number, mnemonic: string, lo: number, hi: number, cpu: Cpu6502, read: (a: number) => number): string {
  const at = (a: number) => ` = ${hex2(read(a))}`;
  switch (mode) {
    case Mode.ZP: return at(lo);
    case Mode.ZPX: { const ea = (lo + cpu.x) & 0xff; return ` @ ${hex2(ea)}${at(ea)}`; }
    case Mode.ZPY: { const ea = (lo + cpu.y) & 0xff; return ` @ ${hex2(ea)}${at(ea)}`; }
    case Mode.ABS: return mnemonic === 'JMP' || mnemonic === 'JSR' ? '' : at(lo | (hi << 8));
    case Mode.ABX: { const ea = ((lo | (hi << 8)) + cpu.x) & 0xffff; return ` @ ${hex4(ea)}${at(ea)}`; }
    case Mode.ABY: { const ea = ((lo | (hi << 8)) + cpu.y) & 0xffff; return ` @ ${hex4(ea)}${at(ea)}`; }
    case Mode.IND: {
      // The pointer's high byte comes from the same page (the JMP ($xxFF) bug).
      // src: https://www.nesdev.org/wiki/Instruction_reference#JMP
      const ptr = lo | (hi << 8);
      return ` = ${hex4(read(ptr) | (read((ptr & 0xff00) | ((ptr + 1) & 0xff)) << 8))}`;
    }
    case Mode.IZX: {
      const ptr = (lo + cpu.x) & 0xff;
      const ea = read(ptr) | (read((ptr + 1) & 0xff) << 8);
      return ` @ ${hex2(ptr)} = ${hex4(ea)}${at(ea)}`;
    }
    case Mode.IZY: {
      const base = read(lo) | (read((lo + 1) & 0xff) << 8);
      const ea = (base + cpu.y) & 0xffff;
      return ` = ${hex4(base)} @ ${hex4(ea)}${at(ea)}`;
    }
    default: return '';
  }
}

export function traceLine(cpu: Cpu6502, read: (a: number) => number, ppuDot?: { line: number; dot: number }): string {
  const pc = cpu.pc;
  const opcode = read(pc);
  const info = OPCODES[opcode];
  const mode = info ? Mode[info.mode] : Mode.IMP;
  const len = modeLength(mode);
  const lo = len > 1 ? read((pc + 1) & 0xffff) : 0;
  const hi = len > 2 ? read((pc + 2) & 0xffff) : 0;
  const bytes = len === 1 ? hex2(opcode) : len === 2 ? `${hex2(opcode)} ${hex2(lo)}` : `${hex2(opcode)} ${hex2(lo)} ${hex2(hi)}`;

  let asm: string;
  if (!info) asm = ` .byte $${hex2(opcode)}`;
  else {
    const name = DISPLAY_NAME[info.mnemonic]; // the same table the disassembler reads
    const operand = operandText(mode, lo, hi, (pc + len) & 0xffff);
    asm = (info.official ? ' ' : '*') + name + (operand ? ` ${operand}` : '') + annotation(mode, info.mnemonic, lo, hi, cpu, read);
  }
  const line = ppuDot ? ppuDot.line : 0, dot = ppuDot ? ppuDot.dot : 0;
  return `${hex4(pc)}  ${bytes.padEnd(8)} ${asm.padEnd(33)}` +
    `A:${hex2(cpu.a)} X:${hex2(cpu.x)} Y:${hex2(cpu.y)} P:${hex2(cpu.p)} SP:${hex2(cpu.s)} ` +
    `PPU:${String(line).padStart(3)},${String(dot).padStart(3)} CYC:${cpu.cycles}`;
}
