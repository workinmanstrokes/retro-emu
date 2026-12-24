// The cartridge side of both buses. One implementation per board; `createMapper` picks it.
// src: docs/hardware/nes/cartridges-mappers.md §3
import type { Cartridge, Mirroring } from '../cartridge';
import { Nrom } from './nrom';

export interface Mapper {
  /** CPU read in $4020-$FFFF. Returns -1 when the board drives nothing there (open bus). */
  cpuRead(a: number): number;
  cpuWrite(a: number, v: number): void;
  /** PPU pattern-table access, $0000-$1FFF. */
  ppuRead(a: number): number;
  ppuWrite(a: number, v: number): void;
  mirroring(): Mirroring;
  irqLine(): boolean;
  onScanline?(): void;
  onPpuA12?(a: number): void;
  /** The battery-backed PRG-RAM, or null when the cartridge has none. */
  batteryRam(): Uint8Array | null;
  serialize(): Uint8Array;
  deserialize(d: Uint8Array): void;
}

const NAMES: Record<number, string> = { 0: 'NROM' };

export function mapperName(n: number): string {
  return NAMES[n] ?? `mapper ${n}`;
}

export function createMapper(cart: Cartridge): Mapper | { error: string } {
  switch (cart.mapper) {
    case 0: return new Nrom(cart);
    default: return { error: `Mapper ${cart.mapper} isn't supported yet.` };
  }
}
