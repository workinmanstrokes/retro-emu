// 6502 disassembler for the trace logger and the debug panel. Pure: it only
// calls `read`, so pass a side-effect-free peek when disassembling I/O space.
// Operand syntax follows the usual 6502 assembler notation.
// src: https://www.nesdev.org/wiki/CPU_addressing_modes, docs/hardware/nes/cpu-6502.md §3
import { DISPLAY_NAME, Mode, OPCODES } from './cpu-tables';

export interface Disassembly {
  len: number;
  bytes: number[];
  text: string;
  /** Present (true) only for an opcode the original 6502 documentation leaves out. */
  unofficial?: true;
}

const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

/** Instruction length in bytes for an addressing mode (Mode value). */
export function modeLength(mode: number): number {
  switch (mode) {
    case Mode.IMP: case Mode.ACC: return 1;
    case Mode.ABS: case Mode.ABX: case Mode.ABY: case Mode.IND: return 3;
    default: return 2;
  }
}

/** Operand text for `mode`, e.g. `$0200,X`; `lo`/`hi` are the operand bytes and
 * `next` is the address after the instruction (for branch targets). */
export function operandText(mode: number, lo: number, hi: number, next: number): string {
  const abs = hex4(lo | (hi << 8));
  switch (mode) {
    case Mode.IMP: return '';
    case Mode.ACC: return 'A';
    case Mode.IMM: return `#$${hex2(lo)}`;
    case Mode.ZP: return `$${hex2(lo)}`;
    case Mode.ZPX: return `$${hex2(lo)},X`;
    case Mode.ZPY: return `$${hex2(lo)},Y`;
    case Mode.ABS: return `$${abs}`;
    case Mode.ABX: return `$${abs},X`;
    case Mode.ABY: return `$${abs},Y`;
    case Mode.IND: return `($${abs})`;
    case Mode.IZX: return `($${hex2(lo)},X)`;
    case Mode.IZY: return `($${hex2(lo)}),Y`;
    case Mode.REL: return `$${hex4((next + ((lo ^ 0x80) - 0x80)) & 0xffff)}`;
    default: throw new Error(`unknown addressing mode ${mode}`);
  }
}

/** Disassembles the instruction at `addr`. Opcodes the CPU doesn't define (JAM
 * and the unstable ones) come out as a one-byte `.byte $xx`. */
export function disassemble(read: (a: number) => number, addr: number): Disassembly {
  const opcode = read(addr);
  const info = OPCODES[opcode];
  if (!info) return { len: 1, bytes: [opcode], text: `.byte $${hex2(opcode)}` };
  const mode = Mode[info.mode];
  const len = modeLength(mode);
  const lo = len > 1 ? read((addr + 1) & 0xffff) : 0;
  const hi = len > 2 ? read((addr + 2) & 0xffff) : 0;
  const bytes = len === 1 ? [opcode] : len === 2 ? [opcode, lo] : [opcode, lo, hi];
  const operand = operandText(mode, lo, hi, (addr + len) & 0xffff);
  const name = DISPLAY_NAME[info.mnemonic];
  const text = operand ? `${name} ${operand}` : name;
  return info.official ? { len, bytes, text } : { len, bytes, text, unofficial: true };
}
