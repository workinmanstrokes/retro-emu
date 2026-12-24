// The debug panel's picture views of the PPU: pattern tables, the four nametables, the 64 sprites and the palette.
// Everything is read with side-effect-free accessors (`ppu.peek`, `ppu.oam`, `ppu.palette`), never through
// $2002/$2004/$2007, so building a view can't disturb the game. $2004 in particular is not an option: while
// rendering the hardware returns the secondary-OAM clear value, and the PPU doesn't model that read.
// Pixels are ABGR like the screen's. Buffers are made once and redrawn in place.
// src: docs/hardware/nes/ppu.md §5 (OAM layout, 8x16 sprites), §7 (attribute tables), §8 (palette);
//      https://www.nesdev.org/wiki/PPU_pattern_tables, https://www.nesdev.org/wiki/PPU_attribute_tables
import type { Frame } from '../core/core';
import { PALETTE_ABGR } from './ppu/palette';
import type { Ppu } from './ppu/ppu';

const frame = (width: number, height: number): Frame => ({ width, height, pixels: new Uint32Array(width * height) });

export class VideoViews {
  // Made on first use: a game that never opens the panel never pays for the 1 MB of nametable pixels.
  private patternsF?: Frame;
  private namesF?: Frame;
  private readonly spriteF: (Frame | undefined)[] = [undefined, undefined]; // 8x8 and 8x16 sprites
  private paletteF?: Frame;
  private readonly colours = new Uint32Array(4); // the tile being drawn

  constructor(private readonly ppu: Ppu) {}

  /** Palette RAM entry as a screen colour; $10/$14/$18/$1C alias $00/$04/$08/$0C. src: ppu.md §8 */
  private colour(i: number): number {
    return PALETTE_ABGR[this.ppu.palette[(i & 0x13) === 0x10 ? i & 0x0f : i] & 0x3f];
  }

  /** Draws one 8x8 tile row by row into `out` at (x, y); colour 0 shows the backdrop. `flipX` and `flipY` mirror it. */
  private tile(out: Frame, x: number, y: number, addr: number, palette: number, flipX = false, flipY = false): void {
    const ppu = this.ppu;
    const c = this.colours;
    c[0] = this.colour(0); c[1] = this.colour(palette + 1); c[2] = this.colour(palette + 2); c[3] = this.colour(palette + 3);
    for (let row = 0; row < 8; row++) {
      const src = flipY ? 7 - row : row;
      const lo = ppu.peek(addr + src), hi = ppu.peek(addr + src + 8);
      const o = (y + row) * out.width + x;
      for (let col = 0; col < 8; col++) {
        const bit = flipX ? col : 7 - col;
        out.pixels[o + col] = c[((lo >> bit) & 1) | (((hi >> bit) & 1) << 1)];
      }
    }
  }

  /** Both pattern tables, 16x16 tiles each, side by side, in background palette 0. */
  patterns(): Frame {
    const out = (this.patternsF ??= frame(256, 128));
    for (let t = 0; t < 2; t++) {
      for (let n = 0; n < 256; n++) this.tile(out, t * 128 + (n & 15) * 8, (n >> 4) * 8, t * 0x1000 + n * 16, 0);
    }
    return out;
  }

  /** All four nametables as the PPU would draw them now: the background pattern table PPUCTRL names, each
   * 2x2-tile block's palette from the attribute table. */
  nametables(): Frame {
    const out = (this.namesF ??= frame(512, 480));
    const base = this.ppu.ctrl & 0x10 ? 0x1000 : 0;
    for (let nt = 0; nt < 4; nt++) {
      const at = 0x2000 + nt * 0x400;
      for (let ty = 0; ty < 30; ty++) {
        for (let tx = 0; tx < 32; tx++) {
          const attr = this.ppu.peek(at + 0x3c0 + (ty >> 2) * 8 + (tx >> 2));
          const pal = (attr >> (((ty >> 1) & 1) * 4 + ((tx >> 1) & 1) * 2)) & 3;
          this.tile(out, (nt & 1) * 256 + tx * 8, (nt >> 1) * 240 + ty * 8, base + this.ppu.peek(at + ty * 32 + tx) * 16, pal * 4);
        }
      }
    }
    return out;
  }

  /** The 64 OAM entries as an 8x8 grid of cells (8x16 sprites make the cells taller), flips and palette applied.
   * Read straight from `ppu.oam`. Entries parked off screen (Y >= $EF) are drawn too: this is a table view. */
  sprites(): Frame {
    const ctrl = this.ppu.ctrl;
    const tall = (ctrl & 0x20) !== 0;
    const out = (this.spriteF[tall ? 1 : 0] ??= tall ? frame(64, 128) : frame(64, 64));
    const cell = tall ? 16 : 8;
    for (let i = 0; i < 64; i++) {
      const tile = this.ppu.oam[i * 4 + 1], attr = this.ppu.oam[i * 4 + 2];
      const x = (i & 7) * 8, y = (i >> 3) * cell;
      const pal = 0x10 + (attr & 3) * 4, flipX = (attr & 0x40) !== 0, flipY = (attr & 0x80) !== 0;
      if (!tall) {
        this.tile(out, x, y, (ctrl & 0x08 ? 0x1000 : 0) + tile * 16, pal, flipX, flipY);
      } else {
        // 8x16: bit 0 of the tile number picks the table, the pair is tile & $FE and the one after; flipping
        // vertically swaps the halves too. src: ppu.md §5
        const top = (tile & 1) * 0x1000 + (tile & 0xfe) * 16;
        this.tile(out, x, y, flipY ? top + 16 : top, pal, flipX, flipY);
        this.tile(out, x, y + 8, flipY ? top : top + 16, pal, flipX, flipY);
      }
    }
    return out;
  }

  /** The 32 palette entries as 16x2 cells: background palettes on the top row, sprite palettes below. */
  palette(): Frame {
    const out = (this.paletteF ??= frame(16, 2));
    for (let i = 0; i < 32; i++) out.pixels[i] = this.colour(i);
    return out;
  }
}
