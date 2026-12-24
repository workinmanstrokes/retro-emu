// Opcode table for the 2A03's 6502 core: addressing mode + operation per opcode.
// src: https://www.nesdev.org/wiki/Instruction_reference (official opcodes, modes)
// src: https://www.nesdev.org/wiki/CPU_unofficial_opcodes (opcode matrix)
// src: docs/hardware/nes/cpu-6502.md §3 (addressing modes), §6 (unofficial)
// Only the 151 official opcodes are defined here; unofficial ones (Task 4) are
// added as more DEFS rows with official = false, and more Op entries if needed.

export const Mode = {
  IMP: 0, ACC: 1, IMM: 2, ZP: 3, ZPX: 4, ZPY: 5, ABS: 6, ABX: 7, ABY: 8,
  IND: 9, IZX: 10, IZY: 11, REL: 12,
} as const;
export type ModeName = keyof typeof Mode;

export const Op = {
  ILL: 0, // not (yet) implemented: step() throws
  ADC: 1, AND: 2, ASL: 3, BCC: 4, BCS: 5, BEQ: 6, BIT: 7, BMI: 8, BNE: 9, BPL: 10,
  BRK: 11, BVC: 12, BVS: 13, CLC: 14, CLD: 15, CLI: 16, CLV: 17, CMP: 18, CPX: 19,
  CPY: 20, DEC: 21, DEX: 22, DEY: 23, EOR: 24, INC: 25, INX: 26, INY: 27, JMP: 28,
  JSR: 29, LDA: 30, LDX: 31, LDY: 32, LSR: 33, NOP: 34, ORA: 35, PHA: 36, PHP: 37,
  PLA: 38, PLP: 39, ROL: 40, ROR: 41, RTI: 42, RTS: 43, SBC: 44, SEC: 45, SED: 46,
  SEI: 47, STA: 48, STX: 49, STY: 50, TAX: 51, TAY: 52, TSX: 53, TXA: 54, TXS: 55,
  TYA: 56,
} as const;
export type OpName = keyof typeof Op;

export interface OpcodeInfo {
  opcode: number;
  mnemonic: OpName;
  mode: ModeName;
  official: boolean;
}

// [opcode, mnemonic, mode]. src: https://www.nesdev.org/wiki/Instruction_reference
const OFFICIAL: [number, OpName, ModeName][] = [
  [0x69, 'ADC', 'IMM'], [0x65, 'ADC', 'ZP'], [0x75, 'ADC', 'ZPX'], [0x6d, 'ADC', 'ABS'],
  [0x7d, 'ADC', 'ABX'], [0x79, 'ADC', 'ABY'], [0x61, 'ADC', 'IZX'], [0x71, 'ADC', 'IZY'],
  [0x29, 'AND', 'IMM'], [0x25, 'AND', 'ZP'], [0x35, 'AND', 'ZPX'], [0x2d, 'AND', 'ABS'],
  [0x3d, 'AND', 'ABX'], [0x39, 'AND', 'ABY'], [0x21, 'AND', 'IZX'], [0x31, 'AND', 'IZY'],
  [0x0a, 'ASL', 'ACC'], [0x06, 'ASL', 'ZP'], [0x16, 'ASL', 'ZPX'], [0x0e, 'ASL', 'ABS'],
  [0x1e, 'ASL', 'ABX'],
  [0x90, 'BCC', 'REL'], [0xb0, 'BCS', 'REL'], [0xf0, 'BEQ', 'REL'], [0x30, 'BMI', 'REL'],
  [0xd0, 'BNE', 'REL'], [0x10, 'BPL', 'REL'], [0x50, 'BVC', 'REL'], [0x70, 'BVS', 'REL'],
  [0x24, 'BIT', 'ZP'], [0x2c, 'BIT', 'ABS'],
  [0x00, 'BRK', 'IMP'],
  [0x18, 'CLC', 'IMP'], [0xd8, 'CLD', 'IMP'], [0x58, 'CLI', 'IMP'], [0xb8, 'CLV', 'IMP'],
  [0xc9, 'CMP', 'IMM'], [0xc5, 'CMP', 'ZP'], [0xd5, 'CMP', 'ZPX'], [0xcd, 'CMP', 'ABS'],
  [0xdd, 'CMP', 'ABX'], [0xd9, 'CMP', 'ABY'], [0xc1, 'CMP', 'IZX'], [0xd1, 'CMP', 'IZY'],
  [0xe0, 'CPX', 'IMM'], [0xe4, 'CPX', 'ZP'], [0xec, 'CPX', 'ABS'],
  [0xc0, 'CPY', 'IMM'], [0xc4, 'CPY', 'ZP'], [0xcc, 'CPY', 'ABS'],
  [0xc6, 'DEC', 'ZP'], [0xd6, 'DEC', 'ZPX'], [0xce, 'DEC', 'ABS'], [0xde, 'DEC', 'ABX'],
  [0xca, 'DEX', 'IMP'], [0x88, 'DEY', 'IMP'],
  [0x49, 'EOR', 'IMM'], [0x45, 'EOR', 'ZP'], [0x55, 'EOR', 'ZPX'], [0x4d, 'EOR', 'ABS'],
  [0x5d, 'EOR', 'ABX'], [0x59, 'EOR', 'ABY'], [0x41, 'EOR', 'IZX'], [0x51, 'EOR', 'IZY'],
  [0xe6, 'INC', 'ZP'], [0xf6, 'INC', 'ZPX'], [0xee, 'INC', 'ABS'], [0xfe, 'INC', 'ABX'],
  [0xe8, 'INX', 'IMP'], [0xc8, 'INY', 'IMP'],
  [0x4c, 'JMP', 'ABS'], [0x6c, 'JMP', 'IND'], [0x20, 'JSR', 'ABS'],
  [0xa9, 'LDA', 'IMM'], [0xa5, 'LDA', 'ZP'], [0xb5, 'LDA', 'ZPX'], [0xad, 'LDA', 'ABS'],
  [0xbd, 'LDA', 'ABX'], [0xb9, 'LDA', 'ABY'], [0xa1, 'LDA', 'IZX'], [0xb1, 'LDA', 'IZY'],
  [0xa2, 'LDX', 'IMM'], [0xa6, 'LDX', 'ZP'], [0xb6, 'LDX', 'ZPY'], [0xae, 'LDX', 'ABS'],
  [0xbe, 'LDX', 'ABY'],
  [0xa0, 'LDY', 'IMM'], [0xa4, 'LDY', 'ZP'], [0xb4, 'LDY', 'ZPX'], [0xac, 'LDY', 'ABS'],
  [0xbc, 'LDY', 'ABX'],
  [0x4a, 'LSR', 'ACC'], [0x46, 'LSR', 'ZP'], [0x56, 'LSR', 'ZPX'], [0x4e, 'LSR', 'ABS'],
  [0x5e, 'LSR', 'ABX'],
  [0xea, 'NOP', 'IMP'],
  [0x09, 'ORA', 'IMM'], [0x05, 'ORA', 'ZP'], [0x15, 'ORA', 'ZPX'], [0x0d, 'ORA', 'ABS'],
  [0x1d, 'ORA', 'ABX'], [0x19, 'ORA', 'ABY'], [0x01, 'ORA', 'IZX'], [0x11, 'ORA', 'IZY'],
  [0x48, 'PHA', 'IMP'], [0x08, 'PHP', 'IMP'], [0x68, 'PLA', 'IMP'], [0x28, 'PLP', 'IMP'],
  [0x2a, 'ROL', 'ACC'], [0x26, 'ROL', 'ZP'], [0x36, 'ROL', 'ZPX'], [0x2e, 'ROL', 'ABS'],
  [0x3e, 'ROL', 'ABX'],
  [0x6a, 'ROR', 'ACC'], [0x66, 'ROR', 'ZP'], [0x76, 'ROR', 'ZPX'], [0x6e, 'ROR', 'ABS'],
  [0x7e, 'ROR', 'ABX'],
  [0x40, 'RTI', 'IMP'], [0x60, 'RTS', 'IMP'],
  [0xe9, 'SBC', 'IMM'], [0xe5, 'SBC', 'ZP'], [0xf5, 'SBC', 'ZPX'], [0xed, 'SBC', 'ABS'],
  [0xfd, 'SBC', 'ABX'], [0xf9, 'SBC', 'ABY'], [0xe1, 'SBC', 'IZX'], [0xf1, 'SBC', 'IZY'],
  [0x38, 'SEC', 'IMP'], [0xf8, 'SED', 'IMP'], [0x78, 'SEI', 'IMP'],
  [0x85, 'STA', 'ZP'], [0x95, 'STA', 'ZPX'], [0x8d, 'STA', 'ABS'], [0x9d, 'STA', 'ABX'],
  [0x99, 'STA', 'ABY'], [0x81, 'STA', 'IZX'], [0x91, 'STA', 'IZY'],
  [0x86, 'STX', 'ZP'], [0x96, 'STX', 'ZPY'], [0x8e, 'STX', 'ABS'],
  [0x84, 'STY', 'ZP'], [0x94, 'STY', 'ZPX'], [0x8c, 'STY', 'ABS'],
  [0xaa, 'TAX', 'IMP'], [0xa8, 'TAY', 'IMP'], [0xba, 'TSX', 'IMP'], [0x8a, 'TXA', 'IMP'],
  [0x9a, 'TXS', 'IMP'], [0x98, 'TYA', 'IMP'],
];

/** Per-opcode info for the disassembler and tests; undefined = not defined yet. */
export const OPCODES: (OpcodeInfo | undefined)[] = new Array(256).fill(undefined);
/** Hot-path lookups used by the interpreter. */
export const OP_OF = new Uint8Array(256); // Op.ILL by default
export const MODE_OF = new Uint8Array(256);

function define(rows: [number, OpName, ModeName][], official: boolean): void {
  for (const [opcode, mnemonic, mode] of rows) {
    if (OPCODES[opcode]) throw new Error(`opcode $${opcode.toString(16)} defined twice`);
    OPCODES[opcode] = { opcode, mnemonic, mode, official };
    OP_OF[opcode] = Op[mnemonic];
    MODE_OF[opcode] = Mode[mode];
  }
}
define(OFFICIAL, true);
