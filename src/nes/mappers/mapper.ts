// The cartridge side of both buses. One implementation per board; `createMapper` picks it.
// src: docs/hardware/nes/cartridges-mappers.md §3
import type { Cartridge, Mirroring } from '../cartridge';
import { Cnrom } from './cnrom';
import { Mmc1 } from './mmc1';
import { Mmc3 } from './mmc3';
import { Nrom } from './nrom';
import { Uxrom } from './uxrom';

export interface Mapper {
  /** CPU read in $4020-$FFFF. Returns -1 when the board drives nothing there (open bus). */
  cpuRead(a: number): number;
  cpuWrite(a: number, v: number): void;
  /** PPU pattern-table access, $0000-$1FFF. */
  ppuRead(a: number): number;
  ppuWrite(a: number, v: number): void;
  mirroring(): Mirroring;
  irqLine(): boolean;
  /** The PPU's pattern-bus A12 line rose after staying low long enough to count (the PPU applies the filter).
   * MMC3 clocks its scanline counter on it. */
  onA12Rise?(): void;
  /** The battery-backed PRG-RAM, or null when the cartridge has none. */
  batteryRam(): Uint8Array | null;
  serialize(): Uint8Array;
  deserialize(d: Uint8Array): void;
}

const NAMES: Record<number, string> = { 0: 'NROM', 1: 'MMC1', 2: 'UxROM', 3: 'CNROM', 4: 'MMC3' };

export function mapperName(n: number): string {
  return NAMES[n] ?? `mapper ${n}`;
}

export function createMapper(cart: Cartridge): Mapper | { error: string } {
  switch (cart.mapper) {
    case 0: return new Nrom(cart);
    case 1: return new Mmc1(cart);
    case 2: return new Uxrom(cart);
    case 3: return new Cnrom(cart);
    case 4: return new Mmc3(cart);
    default: return { error: `Mapper ${cart.mapper} isn't supported yet.` };
  }
}
