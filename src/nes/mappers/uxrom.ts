// Mapper 2 (UxROM): one register picks the 16 KB bank at $8000; $C000 stays on the last bank.
// src: https://www.nesdev.org/wiki/UxROM, docs/hardware/nes/cartridges-mappers.md §5
import type { Cartridge, Mirroring } from '../cartridge';
import { Board, banksOf } from './board';
import type { Mapper } from './mapper';

export class Uxrom implements Mapper {
  private readonly board: Board;
  private readonly banks: number; // 16 KB banks
  private readonly conflicts: boolean;
  private bank = 0;

  constructor(private readonly cart: Cartridge) {
    this.board = new Board(cart, false); // no PRG-RAM on the board
    this.banks = banksOf(cart.prg.length, 0x4000);
    // src: cartridges-mappers.md §5 "Bus conflicts": only submapper 2 is known to be the AND-type board.
    this.conflicts = cart.nes2 && cart.submapper === 2;
  }

  cpuRead(a: number): number {
    if (a < 0x8000) return -1;
    const bank = a < 0xc000 ? this.bank : this.banks - 1;
    return this.cart.prg[bank * 0x4000 + (a & 0x3fff)];
  }

  cpuWrite(a: number, v: number): void {
    if (a < 0x8000) return;
    if (this.conflicts) v &= this.cpuRead(a);
    this.bank = v % this.banks; // src: §3 (a bank number past the end wraps)
  }

  ppuRead(a: number): number { return this.board.chr.length ? this.board.chr[a % this.board.chr.length] : 0; }
  ppuWrite(a: number, v: number): void { this.board.chrWrite(a, v); }
  mirroring(): Mirroring { return this.cart.mirroring; }
  irqLine(): boolean { return false; }
  batteryRam(): Uint8Array | null { return null; }
  serialize(): Uint8Array { return this.board.pack([this.bank]); }
  deserialize(d: Uint8Array): void { this.bank = this.board.unpack(d, 1, 'UxROM')[0] % this.banks; }
}
