// Mapper 0 (NROM): no registers, nothing switches.
// src: https://www.nesdev.org/wiki/NROM, docs/hardware/nes/cartridges-mappers.md §4
import type { Cartridge, Mirroring } from '../cartridge';
import type { Mapper } from './mapper';

export class Nrom implements Mapper {
  private readonly prgRam: Uint8Array;
  private readonly chr: Uint8Array; // CHR-ROM, or CHR-RAM when the cart has none
  private readonly chrWritable: boolean;

  constructor(private readonly cart: Cartridge) {
    this.prgRam = new Uint8Array(cart.prgRamSize);
    this.chrWritable = cart.chr.length === 0;
    this.chr = this.chrWritable ? new Uint8Array(cart.chrRamSize) : cart.chr;
    // src: cartridges-mappers.md §1 (trainer is loaded at $7000, i.e. offset $1000 of the $6000 window)
    if (cart.trainer && this.prgRam.length >= 0x1200) this.prgRam.set(cart.trainer, 0x1000);
  }

  cpuRead(a: number): number {
    if (a >= 0x8000) return this.cart.prg[(a - 0x8000) % this.cart.prg.length]; // 16 KB mirrors into both halves
    if (a >= 0x6000 && this.prgRam.length > 0) return this.prgRam[(a - 0x6000) % this.prgRam.length];
    return -1;
  }

  cpuWrite(a: number, v: number): void {
    if (a >= 0x6000 && a < 0x8000 && this.prgRam.length > 0) this.prgRam[(a - 0x6000) % this.prgRam.length] = v;
  }

  ppuRead(a: number): number {
    return this.chr.length ? this.chr[a % this.chr.length] : 0;
  }

  ppuWrite(a: number, v: number): void {
    if (this.chrWritable && this.chr.length) this.chr[a % this.chr.length] = v;
  }

  mirroring(): Mirroring { return this.cart.mirroring; }
  irqLine(): boolean { return false; }
  batteryRam(): Uint8Array | null { return this.cart.battery && this.prgRam.length ? this.prgRam : null; }

  serialize(): Uint8Array {
    const out = new Uint8Array(this.prgRam.length + (this.chrWritable ? this.chr.length : 0));
    out.set(this.prgRam, 0);
    if (this.chrWritable) out.set(this.chr, this.prgRam.length);
    return out;
  }

  deserialize(d: Uint8Array): void {
    const want = this.prgRam.length + (this.chrWritable ? this.chr.length : 0);
    if (d.length !== want) throw new Error(`NROM state must be ${want} bytes, got ${d.length}`);
    this.prgRam.set(d.subarray(0, this.prgRam.length));
    if (this.chrWritable) this.chr.set(d.subarray(this.prgRam.length));
  }
}
