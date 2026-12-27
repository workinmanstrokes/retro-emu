// iNES / NES 2.0 file parsing. Pure: no emulation state lives here.
// src: docs/hardware/nes/cartridges-mappers.md §1-2
// src: https://www.nesdev.org/wiki/INES, https://www.nesdev.org/wiki/NES_2.0
import { crc32 } from '../core/crc32';

export type Mirroring = 'h' | 'v' | 'single0' | 'single1' | 'four';

export interface Cartridge {
  mapper: number;
  submapper: number;
  nes2: boolean;
  prg: Uint8Array; // PRG-ROM
  chr: Uint8Array; // CHR-ROM; empty when the board has CHR-RAM
  chrRamSize: number;
  prgRamSize: number; // volatile + battery-backed, at $6000-$7FFF
  battery: boolean;
  mirroring: Mirroring; // from the header; mappers with their own control override it
  trainer: Uint8Array | null; // 512 bytes, loaded at $7000
  romId: number; // crc32 of PRG + CHR (header and trainer excluded)
}

export type ParseResult = { ok: true; cart: Cartridge } | { ok: false; error: string };

const HEADER = 16;
const TRAINER = 512;
const PRG_UNIT = 16 * 1024;
const CHR_UNIT = 8 * 1024;

export const NOT_NES_MESSAGE = "This file isn't an NES ROM (it doesn't start with the iNES header).";

export function parseRom(data: Uint8Array): ParseResult {
  // src: https://www.nesdev.org/wiki/INES#iNES_file_format ("NES" + $1A)
  if (data.length < HEADER || data[0] !== 0x4e || data[1] !== 0x45 || data[2] !== 0x53 || data[3] !== 0x1a) {
    return { ok: false, error: NOT_NES_MESSAGE };
  }
  const f6 = data[6], f7 = data[7];
  // src: cartridges-mappers.md §1 "Detection order": (byte7 & 0x0C) == 8 is NES 2.0; == 0 with bytes 12-15
  // zero is plain iNES; anything else is an old or dirty header whose bytes 7-15 can't be trusted.
  const nes2 = (f7 & 0x0c) === 0x08;
  const dirty = !nes2 && ((f7 & 0x0c) !== 0 || data[12] !== 0 || data[13] !== 0 || data[14] !== 0 || data[15] !== 0);

  let mapper = (f6 >> 4) | (dirty ? 0 : f7 & 0xf0); // "DiskDude!" left in bytes 7-15 would corrupt the high nibble
  let submapper = 0;
  let prgUnits = data[4];
  let chrUnits = data[5];
  let prgRamSize: number;
  let chrRamSize: number;
  const battery = (f6 & 2) !== 0;

  if (nes2) {
    mapper |= (data[8] & 0x0f) << 8;
    submapper = data[8] >> 4;
    // src: cartridges-mappers.md §2: size MSB nibble $F selects an exponent-multiplier form
    if ((data[9] & 0x0f) === 0x0f || data[9] >> 4 === 0x0f) {
      return { ok: false, error: "This ROM uses a size format that isn't supported yet." };
    }
    prgUnits |= (data[9] & 0x0f) << 8;
    chrUnits |= (data[9] >> 4) << 8;
    const shift = (n: number): number => (n ? 64 << n : 0); // RAM size = 64 << shift
    prgRamSize = shift(data[10] & 0x0f) + shift(data[10] >> 4);
    chrRamSize = chrUnits === 0 ? shift(data[11] & 0x0f) : 0; // NES 2.0 states CHR-RAM; it isn't implied
  } else {
    prgRamSize = !dirty && data[8] ? data[8] * 8192 : 8192; // 0 implies 8 KB for compatibility
    chrRamSize = chrUnits === 0 ? CHR_UNIT : 0;
  }

  if (prgUnits === 0) return { ok: false, error: 'This ROM has no program code.' };

  const hasTrainer = (f6 & 4) !== 0;
  const prgSize = prgUnits * PRG_UNIT;
  const chrSize = chrUnits * CHR_UNIT;
  const need = HEADER + (hasTrainer ? TRAINER : 0) + prgSize + chrSize;
  if (data.length < need) {
    return { ok: false, error: `This ROM file is cut short: the header promises ${need} bytes but the file has ${data.length}.` };
  }

  let pos = HEADER;
  const trainer = hasTrainer ? data.slice(pos, (pos += TRAINER)) : null;
  const prg = data.slice(pos, (pos += prgSize));
  const chr = data.slice(pos, pos + chrSize);
  const payload = new Uint8Array(prg.length + chr.length);
  payload.set(prg, 0);
  payload.set(chr, prg.length);

  // src: https://www.nesdev.org/wiki/INES#Flags_6: bit 3 four-screen, bit 0 = 1 vertical arrangement
  const mirroring: Mirroring = f6 & 8 ? 'four' : f6 & 1 ? 'v' : 'h';
  return {
    ok: true,
    cart: { mapper, submapper, nes2, prg, chr, chrRamSize, prgRamSize, battery, mirroring, trainer, romId: crc32(payload) },
  };
}
