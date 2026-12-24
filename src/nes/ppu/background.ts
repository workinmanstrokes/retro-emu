// The background half of the PPU's pixel pipeline: the per-tile fetches (2 dots each: nametable, attribute,
// pattern low, pattern high), the latches they fill, and the pixels they turn into.
// src: docs/hardware/nes/ppu.md §2 (fetch addresses, attribute shift), §3 (dot table), §6 step 1
// src: https://www.nesdev.org/wiki/PPU_rendering#Visible_scanlines_(0-239),
//      https://www.nesdev.org/wiki/PPU_scrolling#Tile_and_attribute_fetching
//
// The hardware moves each fetched tile into 16-bit shift registers that shift once per dot; the pixel on
// dot d is the bit fine-X places past the d-1 shifts since dot 1. Shifting by one per dot and picking at
// fine X is the same as reading position (x + fineX) of the line's tile stream: tile 0 and tile 1 come from
// the previous line's dots 321-336, tile k >= 2 from this line's dots 8(k-2)+1..8(k-2)+8. So instead of
// shifting, each finished tile is written as 8 palette indexes at its place in `stream`, and pixel(x)
// reads stream[x + fineX], which also follows mid-line fine X changes exactly like the shifters. Tile k
// is written on dot 8k-9, before the first pixel that can see it (x = 8k-7, on dot 8k-6), and the next
// line's tiles 0-1 only after dot 256, so no pixel reads a position before or after its time. Writing on 1 dot in 8 instead of shifting 4 registers on every dot is what keeps
// tick() cheap. (One difference: the hardware's shifters stop while rendering is off, so a mid-line
// rendering toggle can show stale tiles; here those pixels come from the stream.)
import { CTRL_BG_TABLE, type Scroll } from './registers';

/** The two kinds of PPU bus read the fetches make. `pattern` also tells the mapper about A12. */
export interface FetchBus {
  nametable(addr: number): number;
  pattern(addr: number): number;
}

const STREAM = 34 * 8; // tiles 0-33 of a line: 2 prefetched + 32 fetched on dots 1-256
const PREFETCH = 321; // first dot of the next line's tile 0. src: ppu.md §3 dot table
export const BG_STATE_SIZE = 4 + STREAM;

export class Background {
  // latches filled by this tile's fetches
  private nt = 0;
  private at = 0; // the 2-bit palette number for this tile, already picked out of the attribute byte
  private lo = 0;
  private hi = 0;
  /** The line's tile stream as palette RAM indexes (0-15; 0 = transparent). */
  private readonly stream = new Uint8Array(STREAM);

  /** One dot of the fetch schedule, for dots 1-256 and 321-336. Each fetch reads on the first of its two
   * dots; the tile is complete after the high-plane read (7th dot), and coarse X steps on the 8th. */
  step(dot: number, s: Scroll, ctrl: number, bus: FetchBus): void {
    switch (dot & 7) {
      case 1:
        this.nt = bus.nametable(0x2000 | (s.v & 0x0fff));
        break;
      case 3: {
        const v = s.v;
        const byte = bus.nametable(0x23c0 | (v & 0x0c00) | ((v >> 4) & 0x38) | ((v >> 2) & 0x07));
        // shift = ((coarseY & 2) << 1) | (coarseX & 2); src: ppu.md §2 "Attribute byte"
        this.at = (byte >> (((v >> 4) & 4) | (v & 2))) & 3;
        break;
      }
      case 5:
        this.lo = bus.pattern(this.patternAddr(s, ctrl));
        break;
      case 7:
        this.hi = bus.pattern(this.patternAddr(s, ctrl) + 8);
        // dots 327, 335 -> tiles 0, 1 of the next line; dot 8j+7 -> tile j+2 of this line
        this.commit(dot >= PREFETCH ? dot - PREFETCH - 6 : dot + 9);
        break;
      case 0:
        s.incX();
        break;
    }
  }

  /** Dots 337 and 339: the two unused nametable fetches at the end of a line (MMC5 counts them). */
  dummyFetch(s: Scroll, bus: FetchBus): void {
    bus.nametable(0x2000 | (s.v & 0x0fff));
  }

  /** The background pixel at screen x as a palette RAM index (0-15); 0 when transparent. */
  pixel(x: number, fineX: number): number {
    return this.stream[x + fineX];
  }

  /** Pattern low-plane address: table from PPUCTRL bit 4, 16 bytes per tile, row = fine Y. */
  private patternAddr(s: Scroll, ctrl: number): number {
    return ((ctrl & CTRL_BG_TABLE) << 8) | (this.nt << 4) | ((s.v >> 12) & 7);
  }

  /** The latched tile as 8 pixels, leftmost (bit 7) first. Colour 0 of any palette is transparent. */
  private commit(at: number): void {
    const lo = this.lo, hi = this.hi, base = this.at << 2;
    for (let i = 0; i < 8; i++) {
      const b = 7 - i;
      const p = ((lo >> b) & 1) | (((hi >> b) & 1) << 1);
      this.stream[at + i] = p === 0 ? 0 : base | p;
    }
  }

  save(out: Uint8Array, at: number): void {
    out[at] = this.nt; out[at + 1] = this.at; out[at + 2] = this.lo; out[at + 3] = this.hi;
    out.set(this.stream, at + 4);
  }

  load(d: Uint8Array, at: number): void {
    this.nt = d[at]; this.at = d[at + 1]; this.lo = d[at + 2]; this.hi = d[at + 3];
    this.stream.set(d.subarray(at + 4, at + 4 + STREAM));
  }

  reset(): void {
    this.nt = this.at = this.lo = this.hi = 0;
    this.stream.fill(0);
  }
}
