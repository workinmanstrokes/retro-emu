// What every board here shares: PRG-RAM at $6000, CHR-ROM or CHR-RAM, and the save-state packing around them.
// src: docs/hardware/nes/cartridges-mappers.md §1 (trainer), §3 (bank numbers wrap modulo the bank count), §9
import type { Cartridge } from '../cartridge';

export class Board {
  readonly prgRam: Uint8Array;
  readonly chr: Uint8Array; // CHR-ROM, or CHR-RAM when the cart has none
  readonly chrWritable: boolean;

  constructor(readonly cart: Cartridge, withPrgRam = true) {
    this.prgRam = new Uint8Array(withPrgRam ? cart.prgRamSize : 0);
    this.chrWritable = cart.chr.length === 0;
    this.chr = this.chrWritable ? new Uint8Array(cart.chrRamSize) : cart.chr;
    // src: cartridges-mappers.md §1 (trainer is loaded at $7000, i.e. offset $1000 of the $6000 window)
    if (cart.trainer && this.prgRam.length >= 0x1200) this.prgRam.set(cart.trainer, 0x1000);
  }

  ramRead(a: number): number {
    return this.prgRam.length ? this.prgRam[(a - 0x6000) % this.prgRam.length] : -1;
  }

  ramWrite(a: number, v: number): void {
    if (this.prgRam.length) this.prgRam[(a - 0x6000) % this.prgRam.length] = v;
  }

  chrWrite(off: number, v: number): void {
    if (this.chrWritable && this.chr.length) this.chr[off % this.chr.length] = v;
  }

  battery(): Uint8Array | null {
    return this.cart.battery && this.prgRam.length ? this.prgRam : null;
  }

  /** `regs` (the mapper's own registers), then PRG-RAM, then CHR-RAM if the cart has it. */
  pack(regs: ArrayLike<number>): Uint8Array {
    const out = new Uint8Array(regs.length + this.prgRam.length + (this.chrWritable ? this.chr.length : 0));
    out.set(regs, 0);
    out.set(this.prgRam, regs.length);
    if (this.chrWritable) out.set(this.chr, regs.length + this.prgRam.length);
    return out;
  }

  /** Inverse of `pack`: checks the size, restores both RAMs and returns the register bytes. */
  unpack(d: Uint8Array, nRegs: number, name: string): Uint8Array {
    const want = nRegs + this.prgRam.length + (this.chrWritable ? this.chr.length : 0);
    if (d.length !== want) throw new Error(`${name} state must be ${want} bytes, got ${d.length}`);
    this.prgRam.set(d.subarray(nRegs, nRegs + this.prgRam.length));
    if (this.chrWritable) this.chr.set(d.subarray(nRegs + this.prgRam.length));
    return d.subarray(0, nRegs);
  }
}

/** Number of `size`-byte banks in `len` bytes (at least 1). */
export const banksOf = (len: number, size: number): number => Math.max(1, Math.floor(len / size));
