// Mapper 4 (MMC3, TxROM): 8 KB PRG banks, 2 KB + 1 KB CHR banks, and a scanline counter clocked by the PPU's
// filtered A12 rising edges (the PPU reports them through `onA12Rise`; the low-time filter lives there).
// src: https://www.nesdev.org/wiki/MMC3, docs/hardware/nes/cartridges-mappers.md §8
// Revision: header submapper 4 (NES 2.0) is the "alt" counter (Sharp MMC3A / NEC): the IRQ fires only when the
// counter changes to 0 from non-zero, a pending $C001 reload counting as non-zero. Anything else is the "new"
// behaviour (MMC3B/C): the IRQ fires whenever the counter is 0 after a clock. src: §8 "Counter logic".
// Not modelled: the $A001 PRG-RAM protect bits (the MMC6 uses them differently; §8 says many emulators skip
// them) and the $C001 glitches.
import type { Cartridge, Mirroring } from '../cartridge';
import { Board, banksOf } from './board';
import type { Mapper } from './mapper';

const REG_BYTES = 12; // see serialize()

export class Mmc3 implements Mapper {
  private readonly board: Board;
  private readonly prgBanks: number; // 8 KB
  private readonly chrBanks: number; // 1 KB
  private readonly alt: boolean;
  private readonly fourScreen: boolean;
  private select = 0; // $8000: bits 2-0 register, bit 6 PRG mode, bit 7 CHR inversion
  private readonly r = new Uint8Array(8);
  private readonly prgOff = new Int32Array(4); // byte offsets into PRG for the four 8 KB CPU windows
  private readonly chrOff = new Int32Array(8); // byte offsets into CHR for the eight 1 KB PPU windows
  private horizontal = false; // $A000 bit 0
  private latch = 0;
  private counter = 0;
  private reload = false;
  private enabled = false;
  private irq = false;

  constructor(private readonly cart: Cartridge) {
    this.board = new Board(cart);
    this.prgBanks = banksOf(cart.prg.length, 0x2000);
    this.chrBanks = banksOf(this.board.chr.length, 0x400);
    this.alt = cart.nes2 && cart.submapper === 4;
    this.fourScreen = cart.mirroring === 'four';
    // src: §8 (our choice, not hardware): start with R6 = 0, R7 = 1, mode 0, R0-R5 spread over CHR
    this.r.set([0, 2, 4, 5, 6, 7, 0, 1]);
    this.mapBanks();
  }

  private mapBanks(): void {
    const r = this.r;
    const last = this.prgBanks - 1;
    const swap = (this.select & 0x40) !== 0; // src: §8 PRG layout table
    const prg = [swap ? last - 1 : r[6] & 0x3f, r[7] & 0x3f, swap ? r[6] & 0x3f : last - 1, last];
    for (let i = 0; i < 4; i++) this.prgOff[i] = (prg[i] % this.prgBanks) * 0x2000;
    // src: §8 CHR layout table: R0/R1 are 2 KB (low bit ignored), R2-R5 1 KB; bit 7 swaps the two halves
    const lo = [r[0] & 0xfe, r[0] | 1, r[1] & 0xfe, r[1] | 1];
    const hi = [r[2], r[3], r[4], r[5]];
    const inv = (this.select & 0x80) !== 0;
    for (let i = 0; i < 4; i++) {
      this.chrOff[i] = ((inv ? hi[i] : lo[i]) % this.chrBanks) * 0x400;
      this.chrOff[i + 4] = ((inv ? lo[i] : hi[i]) % this.chrBanks) * 0x400;
    }
  }

  cpuRead(a: number): number {
    if (a >= 0x8000) return this.cart.prg[this.prgOff[(a >> 13) & 3] + (a & 0x1fff)];
    return a >= 0x6000 ? this.board.ramRead(a) : -1;
  }

  cpuWrite(a: number, v: number): void {
    if (a < 0x8000) { if (a >= 0x6000) this.board.ramWrite(a, v); return; }
    const odd = (a & 1) !== 0;
    switch ((a >> 13) & 3) { // address bits 14-13 pick the register pair, bit 0 the member. src: §8 table
      case 0:
        if (!odd) { this.select = v; this.mapBanks(); }
        else { this.r[this.select & 7] = v; this.mapBanks(); }
        break;
      case 1:
        if (!odd) this.horizontal = (v & 1) !== 0;
        break; // $A001 (PRG-RAM protect) is ignored
      case 2:
        if (!odd) this.latch = v;
        else { this.counter = 0; this.reload = true; } // $C001: clear the counter, reload at the next clock
        break;
      default:
        if (!odd) { this.enabled = false; this.irq = false; } // $E000: disable and acknowledge
        else this.enabled = true;
    }
  }

  ppuRead(a: number): number {
    return this.board.chr.length ? this.board.chr[this.chrOff[(a >> 10) & 7] + (a & 0x3ff)] : 0;
  }

  ppuWrite(a: number, v: number): void { this.board.chrWrite(this.chrOff[(a >> 10) & 7] + (a & 0x3ff), v); }

  /** One filtered A12 rising edge. src: §8 "Counter logic on each filtered A12 rising edge" */
  onA12Rise(): void {
    const reloading = this.counter === 0 || this.reload;
    const fromNonZero = this.counter !== 0 || this.reload; // alt: a pending reload counts as non-zero
    this.counter = reloading ? this.latch : this.counter - 1;
    this.reload = false;
    if (this.counter === 0 && this.enabled && (!this.alt || fromNonZero)) this.irq = true;
  }

  mirroring(): Mirroring {
    return this.fourScreen ? 'four' : this.horizontal ? 'h' : 'v'; // src: §8 ($A000 bit 0: 0 vertical, 1 horizontal)
  }

  irqLine(): boolean { return this.irq; }
  batteryRam(): Uint8Array | null { return this.board.battery(); }

  serialize(): Uint8Array {
    const f = (+this.horizontal) | (+this.reload << 1) | (+this.enabled << 2) | (+this.irq << 3);
    return this.board.pack([this.select, ...this.r, this.latch, this.counter, f]);
  }

  deserialize(d: Uint8Array): void {
    const g = this.board.unpack(d, REG_BYTES, 'MMC3');
    this.select = g[0];
    this.r.set(g.subarray(1, 9));
    this.latch = g[9]; this.counter = g[10];
    this.horizontal = (g[11] & 1) !== 0; this.reload = (g[11] & 2) !== 0; this.enabled = (g[11] & 4) !== 0; this.irq = (g[11] & 8) !== 0;
    this.mapBanks();
  }
}
