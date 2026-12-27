// The sprite half of the PPU's pixel pipeline: per-line evaluation into secondary OAM (with the overflow
// bug), the dots 257-320 fetches, and the next line's sprite pixels.
// src: docs/hardware/nes/ppu.md §3 (dot table), §5 (OAM layout, evaluation, overflow bug, sprite 0), §6
// src: https://www.nesdev.org/wiki/PPU_sprite_evaluation, https://www.nesdev.org/wiki/PPU_OAM,
//      https://www.nesdev.org/wiki/PPU_rendering#Cycles_257-320, https://www.nesdev.org/wiki/PPU_sprite_priority
//
// The hardware loads 8 sprite shifters (pattern pair, attribute latch, X counter) during dots 257-320 and
// they output on the next line. Their output on that line is fully known once the fetches are done: the
// pixel at x is the first slot (lowest OAM index) whose 8 pixels cover x with a non-zero pattern. So each
// slot's two pattern bytes are written, on the dot of the second read, into `out` (one byte per screen x,
// earlier slots kept where they are opaque), and pixel(x) is one array read. PPUMASK's sprite-enable and
// left-clip bits are still applied live, per pixel, by the PPU. The fetches keep the hardware's bus timing
// (pattern reads on slot phases 4 and 6, i.e. dots 261, 263, ...), which MMC3's A12 counter depends on.
import { CTRL_SPRITE_16, CTRL_SPRITE_TABLE } from './registers';
import type { FetchBus } from './background';

export const SPRITE_FIRST = 257;
/** Dots 1-64 fill secondary OAM with $FF; evaluate() needs calling only from this dot. src: ppu.md §5 step 1 */
export const EVAL_CLEARED = 64;
const EVAL_FIRST = 65; // dots 65-256: evaluation, a read on odd dots, a write on even. src: nesdev Details

/** `out` byte: bits 4-0 palette RAM index ($10-$1F), set only when the pixel is opaque. */
export const SPR_BEHIND = 0x20; // attribute bit 5: behind an opaque background pixel
export const SPR_ZERO = 0x40; // this pixel is OAM sprite 0's (slot 0 came from sprite 0)

/** Byte bit-reversal, for horizontal flip. */
const REVERSE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let r = 0;
  for (let b = 0; b < 8; b++) if (i & (1 << b)) r |= 0x80 >> b;
  REVERSE[i] = r;
}

const FLAG_DONE = 1, FLAG_ZERO_FOUND = 2, FLAG_ZERO_DRAWN = 4;
export const SPRITE_STATE_SIZE = 32 + 256 + 9;

export class Sprites {
  /** Secondary OAM: up to 8 sprites (Y, tile, attributes, X) for the next line. */
  readonly secondary = new Uint8Array(32);
  /** The current line's sprite pixels, filled during the previous line's dots 257-320. */
  private readonly out = new Uint8Array(256);
  // evaluation state. src: nesdev PPU_sprite_evaluation "Details" (n = sprite, m = byte)
  private n = 0;
  private m = 0;
  private count = 0; // sprites found (secondary OAM slots used)
  private read = 0; // the byte read on the odd dot, used on the even dot
  private flags = 0;
  // fetch state
  private drawCount = 0; // slots that hold a sprite for the line being fetched
  private lo = 0;
  private addr = 0;

  constructor(private readonly oam: Uint8Array) {}

  /** One dot of a visible line with rendering on. Returns true on the dot the overflow flag sets.
   * `line` is the current scanline: the sprites found appear on line + 1, so a sprite with OAM Y is in
   * range when 0 <= line - Y < height. src: ppu.md §5 "Y ... minus 1", evaluation section.
   * Called for dots EVAL_CLEARED-256. The search starts at sprite 0. (Hardware starts at OAMADDR, which dots 257-320 of the previous line
   * force to 0; a $2003 write mid-line that leaves it non-zero misaligns the search. Not modelled.) */
  evaluate(dot: number, line: number, ctrl: number): boolean {
    if (dot === EVAL_CLEARED) { this.secondary.fill(0xff); return false; }
    if (dot === EVAL_FIRST) { this.n = this.m = this.count = 0; this.flags &= ~(FLAG_DONE | FLAG_ZERO_FOUND); }
    if (this.flags & FLAG_DONE) return false;
    if (dot & 1) { this.read = this.oam[(this.n << 2) | this.m]; return false; }
    const v = this.read;
    const height = ctrl & CTRL_SPRITE_16 ? 16 : 8;
    if (this.count < 8) {
      // Copying into secondary OAM: Y first; if it is in range, the other 3 bytes follow.
      this.secondary[(this.count << 2) | this.m] = v;
      if (this.m === 0) {
        if (line - v >= 0 && line - v < height) {
          if (this.n === 0) this.flags |= FLAG_ZERO_FOUND;
          this.m = 1;
        } else this.nextSprite();
      } else if (++this.m === 4) {
        this.m = 0;
        this.count++;
        this.nextSprite();
      }
      return false;
    }
    // Overflow search, with the hardware bug: a miss bumps m as well as n, so the bytes checked walk
    // diagonally (sprite 9's Y, 10's tile, 11's attributes, 12's X, 13's Y, ...). src: ppu.md §5
    // "The sprite overflow bug"; nesdev "Sprite overflow bug". A hit sets the flag, which then cannot clear
    // until pre-render, so nothing after it matters to the flag and the search stops there.
    if (line - v >= 0 && line - v < height) { this.flags |= FLAG_DONE; return true; }
    this.m = (this.m + 1) & 3;
    this.nextSprite();
    return false;
  }

  private nextSprite(): void {
    if (++this.n === 64) { this.n = 0; this.flags |= FLAG_DONE; }
  }

  /** Dots 257-320 of a visible or pre-render line: 8 slots x 8 dots (garbage nametable, garbage nametable,
   * pattern low, pattern high). `v` is the scroll address the garbage reads use. Evaluation does not run on
   * pre-render, so nothing fetched there is drawn (no sprites on line 0). src: ppu.md §3 dot table, §5 */
  fetch(dot: number, line: number, ctrl: number, v: number, preRender: boolean, bus: FetchBus): void {
    const rel = dot - SPRITE_FIRST;
    const slot = rel >> 3;
    switch (rel & 7) {
      case 0:
        if (slot === 0) {
          this.out.fill(0);
          this.drawCount = preRender ? 0 : this.count;
          this.flags = preRender || !(this.flags & FLAG_ZERO_FOUND) ? this.flags & ~FLAG_ZERO_DRAWN : this.flags | FLAG_ZERO_DRAWN;
        }
        bus.nametable(0x2000 | (v & 0x0fff));
        break;
      case 2:
        bus.nametable(0x2000 | (v & 0x0fff));
        break;
      case 4:
        this.addr = this.patternAddr(slot, line, ctrl);
        this.lo = bus.pattern(this.addr);
        break;
      case 6: {
        const hi = bus.pattern(this.addr + 8);
        if (slot < this.drawCount) this.place(slot, this.lo, hi);
        break;
      }
    }
  }

  /** Low-plane address of this slot's row for the next line. An empty slot holds $FF bytes and fetches
   * tile $FF row 0 ($1FE0 in 8x16 mode), as the hardware does for unused slots. src: ppu.md §5 step 4;
   * OAM byte 1 for 8x16 (bit 0 = table, tile & $FE = top half, next tile = bottom half). */
  private patternAddr(slot: number, line: number, ctrl: number): number {
    const s = this.secondary, i = slot << 2;
    const tile = s[i + 1];
    const tall = (ctrl & CTRL_SPRITE_16) !== 0;
    let row = 0;
    if (slot < this.count) {
      row = (line - s[i]) & (tall ? 15 : 7);
      if (s[i + 2] & 0x80) row ^= tall ? 15 : 7; // vertical flip (8x16: flips both tiles and swaps them)
    }
    if (!tall) return ((ctrl & CTRL_SPRITE_TABLE) << 9) | (tile << 4) | row;
    return ((tile & 1) << 12) | (((tile & 0xfe) | (row >> 3)) << 4) | (row & 7);
  }

  /** One slot's 8 pixels into `out`, behind any earlier (higher-priority) slot's opaque pixels. */
  private place(slot: number, lo: number, hi: number): void {
    const i = slot << 2, attr = this.secondary[i + 2], x = this.secondary[i + 3];
    if (attr & 0x40) { lo = REVERSE[lo]; hi = REVERSE[hi]; } // horizontal flip
    const tag = 0x10 | ((attr & 3) << 2) | (attr & 0x20 ? SPR_BEHIND : 0) |
      (slot === 0 && this.flags & FLAG_ZERO_DRAWN ? SPR_ZERO : 0);
    const end = x + 8 > 256 ? 256 - x : 8; // pixels past x = 255 are off the right edge
    for (let k = 0; k < end; k++) {
      const b = 7 - k;
      const p = ((lo >> b) & 1) | (((hi >> b) & 1) << 1);
      if (p !== 0 && this.out[x + k] === 0) this.out[x + k] = tag | p;
    }
  }

  /** The sprite pixel at screen x for the current line: 0 when transparent, else an `out` byte. */
  pixel(x: number): number {
    return this.out[x];
  }

  save(d: Uint8Array, at: number): void {
    d.set(this.secondary, at); d.set(this.out, at + 32);
    const o = at + 32 + 256;
    d[o] = this.n; d[o + 1] = this.m; d[o + 2] = this.count; d[o + 3] = this.read; d[o + 4] = this.flags;
    d[o + 5] = this.drawCount; d[o + 6] = this.lo; d[o + 7] = this.addr & 0xff; d[o + 8] = this.addr >> 8;
  }

  load(d: Uint8Array, at: number): void {
    this.secondary.set(d.subarray(at, at + 32)); this.out.set(d.subarray(at + 32, at + 32 + 256));
    const o = at + 32 + 256;
    this.n = d[o]; this.m = d[o + 1]; this.count = d[o + 2]; this.read = d[o + 3]; this.flags = d[o + 4];
    this.drawCount = d[o + 5]; this.lo = d[o + 6]; this.addr = d[o + 7] | (d[o + 8] << 8);
  }

  reset(): void {
    this.secondary.fill(0xff); this.out.fill(0);
    this.n = this.m = this.count = this.read = this.flags = this.drawCount = this.lo = this.addr = 0;
  }
}
