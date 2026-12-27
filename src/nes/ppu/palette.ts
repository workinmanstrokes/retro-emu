// The 2C02's 64 colours as ABGR words (the byte order ImageData wants on little-endian machines).
// Values: the NESdev wiki's "2C02G_U_wiki" palette ($00-$3F, the un-emphasized block), generated with
// Pally v0.23.0 and published on the wiki under MIT-0.
// src: https://www.nesdev.org/w/index.php?title=File:2C02G_U_wiki.pal&oldid=24025
// src: https://www.nesdev.org/wiki/PPU_palettes#2C02 (the wiki gives no single "correct" RGB; this is its own)
// Colour index = value (bits 5-4) + hue (bits 3-0); src: docs/hardware/nes/ppu.md §8.
// Emphasis (PPUMASK bits 7-5) is not applied yet: the wiki file's other 448 entries cover it.

// prettier-ignore
const RGB: readonly number[] = [
  0x575757, 0x000c8e, 0x0800a6, 0x340096, 0x550061, 0x630015, 0x5a0000, 0x3c0e00,
  0x112800, 0x003b00, 0x004200, 0x003a05, 0x002652, 0x000000, 0x000000, 0x000000,
  0xa5a5a5, 0x0041d9, 0x2f1eff, 0x6704f2, 0x9400b4, 0xaa0057, 0xa31800, 0x803900,
  0x4b5b00, 0x137600, 0x008100, 0x007923, 0x006288, 0x000000, 0x000000, 0x000000,
  0xffffff, 0x4a9fff, 0x797eff, 0xaf63ff, 0xdd55ff, 0xf757c2, 0xf76a63, 0xdc8810,
  0xaea900, 0x78c400, 0x4ad211, 0x2fcf64, 0x2fbdc4, 0x414141, 0x000000, 0x000000,
  0xffffff, 0xb9ddff, 0xcad1ff, 0xdec6ff, 0xf0c0ff, 0xfcc0ee, 0xfdc6ca, 0xf5d0aa,
  0xe4dd95, 0xd0e892, 0xbdeea2, 0xb2eec0, 0xb0e8e3, 0xb3b3b3, 0x000000, 0x000000,
];

/** Colour index (0-63) to opaque ABGR. */
export const PALETTE_ABGR: Uint32Array = Uint32Array.from(RGB, (rgb) =>
  (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)) >>> 0);
