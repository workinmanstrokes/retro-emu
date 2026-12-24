// Mapper 3 (CNROM): fixed PRG; a write picks one of up to four 8 KB CHR banks.
// src: https://www.nesdev.org/wiki/CNROM, docs/hardware/nes/cartridges-mappers.md §6
import type { Cartridge, Mirroring } from '../cartridge';
import { Board, banksOf } from './board';
import type { Mapper } from './mapper';

export class Cnrom implements Mapper {
  private readonly board: Board;
  private readonly banks: number; // 8 KB CHR banks
  private readonly conflicts: boolean;
  private bank = 0;

  constructor(private readonly cart: Cartridge) {
    this.board = new Board(cart, false);
    this.banks = banksOf(this.board.chr.length, 0x2000);
    this.conflicts = cart.nes2 && cart.submapper === 2; // src: §6 (submapper 2 = AND-type bus conflicts)
  }

  cpuRead(a: number): number {
    return a < 0x8000 ? -1 : this.cart.prg[(a - 0x8000) % this.cart.prg.length]; // 16 KB mirrors like NROM
  }

  cpuWrite(a: number, v: number): void {
    if (a < 0x8000) return;
    if (this.conflicts) v &= this.cpuRead(a);
    this.bank = (v & 3) % this.banks; // src: §6 (low 2 bits)
  }

  ppuRead(a: number): number { return this.board.chr.length ? this.board.chr[this.bank * 0x2000 + a] : 0; }
  ppuWrite(a: number, v: number): void { this.board.chrWrite(this.bank * 0x2000 + a, v); }
  mirroring(): Mirroring { return this.cart.mirroring; }
  irqLine(): boolean { return false; }
  batteryRam(): Uint8Array | null { return null; }
  serialize(): Uint8Array { return this.board.pack([this.bank]); }
  deserialize(d: Uint8Array): void { this.bank = this.board.unpack(d, 1, 'CNROM')[0] % this.banks; }
}
