// The PPU's register bits and its internal scroll registers v, t, x, w ("loopy" registers).
// src: docs/hardware/nes/ppu.md §1 (register bits), §2 (v/t/x/w, what each access does, increments)
// src: https://www.nesdev.org/wiki/PPU_registers, https://www.nesdev.org/wiki/PPU_scrolling

// PPUCTRL ($2000). src: ppu.md §1 PPUCTRL
export const CTRL_NAMETABLE = 0x03;
export const CTRL_INC32 = 0x04;
export const CTRL_SPRITE_TABLE = 0x08;
export const CTRL_BG_TABLE = 0x10;
export const CTRL_SPRITE_16 = 0x20;
export const CTRL_NMI = 0x80;

// PPUMASK ($2001). src: ppu.md §1 PPUMASK
export const MASK_GREY = 0x01;
export const MASK_BG_LEFT = 0x02;
export const MASK_SPRITE_LEFT = 0x04;
export const MASK_BG = 0x08;
export const MASK_SPRITES = 0x10;
export const MASK_RENDER = MASK_BG | MASK_SPRITES; // "rendering is enabled" = either bit

// PPUSTATUS ($2002). src: ppu.md §1 PPUSTATUS
export const STATUS_OVERFLOW = 0x20;
export const STATUS_SPRITE0 = 0x40;
export const STATUS_VBLANK = 0x80;

/** v and t layout: yyy NN YYYYY XXXXX (fine Y, nametable, coarse Y, coarse X). src: ppu.md §2 */
export class Scroll {
  v = 0; // current VRAM address, 15 bits
  t = 0; // temporary address, 15 bits
  x = 0; // fine X, 3 bits
  w = false; // first/second write toggle shared by $2005/$2006

  /** $2000 write: t's nametable bits from d bits 1-0. */
  writeCtrl(d: number): void {
    this.t = (this.t & ~0x0c00) | ((d & 0x03) << 10);
  }

  /** $2005: first write coarse X + fine X, second write coarse Y + fine Y. */
  writeScroll(d: number): void {
    if (!this.w) {
      this.t = (this.t & ~0x001f) | (d >> 3);
      this.x = d & 7;
    } else {
      this.t = (this.t & ~0x73e0) | ((d & 0x07) << 12) | ((d & 0xf8) << 2);
    }
    this.w = !this.w;
  }

  /** $2006: first write t bits 13-8 (bit 14 forced to 0), second write t bits 7-0 and v <- t.
   * The copy is immediate (hardware is 1-1.5 dots late; ppu.md §2 notes this only matters mid-scanline). */
  writeAddr(d: number): void {
    if (!this.w) this.t = (this.t & 0x00ff) | ((d & 0x3f) << 8);
    else { this.t = (this.t & 0x7f00) | d; this.v = this.t; }
    this.w = !this.w;
  }

  /** Coarse X increment, wrapping into the horizontal neighbour nametable. src: ppu.md §2 "coarse X increment" */
  incX(): void {
    const v = this.v;
    this.v = (v & 0x1f) === 31 ? (v & ~0x001f) ^ 0x0400 : v + 1;
  }

  /** Fine Y increment, carrying into coarse Y; row 29 wraps to the vertical neighbour, rows 30/31 wrap in place.
   * src: ppu.md §2 "Y increment" */
  incY(): void {
    let v = this.v;
    if ((v & 0x7000) !== 0x7000) { this.v = v + 0x1000; return; }
    v &= ~0x7000;
    let y = (v & 0x03e0) >> 5;
    if (y === 29) { y = 0; v ^= 0x0800; } else if (y === 31) y = 0; else y++;
    this.v = (v & ~0x03e0) | (y << 5);
  }

  /** Dot 257: v's horizontal bits (nametable X, coarse X) from t. */
  copyX(): void {
    this.v = (this.v & ~0x041f) | (this.t & 0x041f);
  }

  /** Pre-render dots 280-304: v's vertical bits (fine Y, nametable Y, coarse Y) from t. */
  copyY(): void {
    this.v = (this.v & ~0x7be0) | (this.t & 0x7be0);
  }
}
