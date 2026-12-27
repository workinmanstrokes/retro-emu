// Mapper 1 (MMC1, SxROM): a 5-bit serial port at $8000-$FFFF feeds four registers.
// src: https://www.nesdev.org/wiki/MMC1, docs/hardware/nes/cartridges-mappers.md §7
// Not modelled: the "ignore a write on the cycle after a write" rule (needs per-cycle write timing from the bus;
// it only matters to read-modify-write writes such as Bill & Ted's), the MMC1B PRG-RAM disable bit (PRG-RAM is
// always enabled, as on an MMC1A), and SOROM/SXROM PRG-RAM banking. 512 KB PRG (SUROM) is handled.
import type { Cartridge, Mirroring } from '../cartridge';
import { Board, banksOf } from './board';
import type { Mapper } from './mapper';

const CHR_4K_MODE = 0x10; // control bit 4: two 4 KB banks (else one 8 KB bank)
const BLOCK_256K = 0x40000;
// src: §7 Control bits 1-0: 0 one-screen A, 1 one-screen B, 2 vertical, 3 horizontal
const MIRRORS: readonly Mirroring[] = ['single0', 'single1', 'v', 'h'];

export class Mmc1 implements Mapper {
  private readonly board: Board;
  private readonly prgBanks: number; // 16 KB banks within a 256 KB block (or fewer)
  private readonly chrBanks: number; // 4 KB banks
  private shift = 0; // bits collected so far, LSB first
  private count = 0; // how many are in `shift`
  private control = 0x0c; // src: §7 "Power-up state": PRG mode 3 (last bank fixed at $C000)
  private chr0 = 0;
  private chr1 = 0;
  private prg = 0;

  constructor(private readonly cart: Cartridge) {
    this.board = new Board(cart);
    this.prgBanks = Math.min(banksOf(cart.prg.length, 0x4000), 16);
    this.chrBanks = banksOf(this.board.chr.length, 0x1000);
  }

  /** Offset of the 256 KB PRG block: CHR bank 0 bit 4 is PRG A18 on 512 KB boards. src: §7 Notes (SUROM) */
  private block(): number {
    return this.cart.prg.length > BLOCK_256K && (this.chr0 & 0x10) !== 0 ? BLOCK_256K : 0;
  }

  cpuRead(a: number): number {
    if (a >= 0x8000) {
      const mode = (this.control >> 2) & 3;
      let bank: number;
      if (mode < 2) bank = ((this.prg & 0x0e) | ((a >> 14) & 1)) % this.prgBanks; // 32 KB: low bit ignored
      else if (mode === 2) bank = a < 0xc000 ? 0 : this.prg % this.prgBanks; // first bank fixed
      else bank = a < 0xc000 ? this.prg % this.prgBanks : this.prgBanks - 1; // last bank fixed
      return this.cart.prg[this.block() + bank * 0x4000 + (a & 0x3fff)];
    }
    return a >= 0x6000 ? this.board.ramRead(a) : -1;
  }

  cpuWrite(a: number, v: number): void {
    if (a < 0x8000) { if (a >= 0x6000) this.board.ramWrite(a, v); return; }
    if (v & 0x80) { // src: §7 "write with bit 7 set -> clear the shift register, Control |= $0C"
      this.shift = this.count = 0;
      this.control |= 0x0c;
      return;
    }
    this.shift |= (v & 1) << this.count;
    if (++this.count < 5) return;
    const value = this.shift;
    this.shift = this.count = 0;
    switch ((a >> 13) & 3) { // src: §7 "Address bits 14-13 of the fifth write pick the register"
      case 0: this.control = value; break;
      case 1: this.chr0 = value; break;
      case 2: this.chr1 = value; break;
      default: this.prg = value & 0x0f; break;
    }
  }

  private chrOffset(a: number): number {
    let bank: number;
    if (this.control & CHR_4K_MODE) bank = a < 0x1000 ? this.chr0 : this.chr1;
    else bank = (this.chr0 & 0x1e) | (a >> 12); // 8 KB: the low bit is ignored
    return (bank % this.chrBanks) * 0x1000 + (a & 0xfff);
  }

  ppuRead(a: number): number { return this.board.chr.length ? this.board.chr[this.chrOffset(a)] : 0; }
  ppuWrite(a: number, v: number): void { this.board.chrWrite(this.chrOffset(a), v); }
  mirroring(): Mirroring { return MIRRORS[this.control & 3]; }
  irqLine(): boolean { return false; }
  batteryRam(): Uint8Array | null { return this.board.battery(); }

  serialize(): Uint8Array {
    return this.board.pack([this.shift, this.count, this.control, this.chr0, this.chr1, this.prg]);
  }

  deserialize(d: Uint8Array): void {
    const r = this.board.unpack(d, 6, 'MMC1');
    [this.shift, this.count, this.control, this.chr0, this.chr1, this.prg] = [r[0] & 0x1f, Math.min(r[1], 4), r[2] & 0x1f, r[3] & 0x1f, r[4] & 0x1f, r[5] & 0x0f];
  }
}
