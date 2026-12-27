// The four unstable unofficial opcodes run with one fixed choice for their analog bits.
// src: https://www.nesdev.org/wiki/CPU_unofficial_opcodes (XAA, AHX, TAS)
import { describe, expect, test } from 'vitest';
import { Nes } from '../../src/nes/nes';
import { buildRom } from './harness';

function run(prg: number[], steps: number): Nes {
  const nes = new Nes();
  nes.load(buildRom({ prg }));
  for (let i = 0; i < steps; i++) nes.cpu.step();
  return nes;
}

describe('unstable opcodes', () => {
  test('XAA #imm: A = X & imm, 2 cycles', () => {
    const nes = run([0xa2, 0xf0, 0xa9, 0xff], 2); // LDX #$F0; LDA #$FF; the next bytes are XAA #$3C
    expect(nes.cpu.a).toBe(0xff);
    const x = run([0xa2, 0xf0, 0xa9, 0xff, 0x8b, 0x3c], 2);
    expect(x.cpu.step()).toBe(2);
    expect(x.cpu.a).toBe(0x30);
  });

  test('AHX abs,Y stores A & X & (high byte + 1)', () => {
    // LDX #$FF; LDA #$0F; LDY #0; AHX $0100,Y  -> 0x0F & 0xFF & 0x02 = 0x02 at $0100
    const nes = run([0xa2, 0xff, 0xa9, 0x0f, 0xa0, 0x00, 0x9f, 0x00, 0x01], 4);
    expect(nes.peek(0x100)).toBe(0x02);
  });

  test('AHX (ind),Y stores A & X & (high byte + 1)', () => {
    // pointer $10/$11 = $0300; LDA #$03 STA $11 ... then LDX #$FF LDA #$0F LDY #0 AHX ($10),Y -> & $04 = $04
    const nes = run([0xa9, 0x03, 0x85, 0x11, 0xa9, 0x00, 0x85, 0x10, 0xa2, 0xff, 0xa9, 0x0f, 0xa0, 0x00, 0x93, 0x10], 8);
    expect(nes.peek(0x300)).toBe(0x04);
  });

  test('TAS abs,Y sets S = A & X and stores S & (high byte + 1)', () => {
    const nes = run([0xa2, 0xff, 0xa9, 0x0f, 0xa0, 0x00, 0x9b, 0x00, 0x01], 4);
    expect(nes.cpu.s).toBe(0x0f);
    expect(nes.peek(0x100)).toBe(0x02);
  });
});
