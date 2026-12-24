// The 2C02 PPU, one dot per tick(): frame timing, the CPU-facing registers, PPU memory (nametables via the
// cartridge's mirroring, palette RAM), the vblank flag and /NMI, and the pixel mux of the background
// (background.ts) and sprite (sprites.ts) pipelines, with sprite 0 hit and the overflow flag.
// Timing comes from the RegionTiming passed in, never from literals.
// src: docs/hardware/nes/ppu.md (§1 registers, §2 scrolling, §3 frame timing, §4 vblank/NMI, §5, §6, §8)
// src: docs/hardware/nes/ppu-nmi-timing.md, docs/hardware/nes/memory-map.md §3 (PPU memory map)
// src: https://www.nesdev.org/wiki/PPU_rendering, https://www.nesdev.org/wiki/PPU_frame_timing,
//      https://www.nesdev.org/wiki/NMI
import type { RegionTiming } from '../../core/region';
import type { Mirroring } from '../cartridge';
import type { Mapper } from '../mappers/mapper';
import { Background, BG_STATE_SIZE, type FetchBus } from './background';
import { PALETTE_ABGR } from './palette';
import {
  CTRL_INC32, CTRL_NMI, MASK_BG, MASK_BG_LEFT, MASK_GREY, MASK_RENDER, MASK_SPRITE_LEFT, MASK_SPRITES,
  Scroll, STATUS_OVERFLOW, STATUS_SPRITE0, STATUS_VBLANK,
} from './registers';
import { EVAL_CLEARED, SPR_BEHIND, SPR_ZERO, SPRITE_FIRST, SPRITE_STATE_SIZE, Sprites } from './sprites';

export const WIDTH = 256;
export const HEIGHT = 240; // visible lines 0-239; line 240 is post-render. src: ppu.md §3

// Dot numbers of the fetch schedule within a line. They are the 2C02's pipeline, the same in every region.
// src: ppu.md §3 "What happens on each dot of a visible scanline"
const BG_LAST = 256; // dots 1-256: tiles for this line
// dots 257-320 (SPRITE_FIRST..SPRITE_LAST): sprite fetches for the next line; OAMADDR held at 0
const SPRITE_LAST = 320;
const PREFETCH_LAST = 336; // dots 321-336: the first two tiles of the next line
const COPY_Y_FIRST = 280; // pre-render dots 280-304: vertical scroll bits t -> v. src: ppu.md §2
const COPY_Y_LAST = 304;
const A12_FILTER_CPU_CYCLES = 3;

/** Logical nametable (0-3) to 1 KB VRAM bank, by the cartridge's wiring. src: memory-map.md §3 */
const NAMETABLE_BANK: Record<Mirroring, readonly number[]> = {
  h: [0, 0, 1, 1], v: [0, 1, 0, 1], single0: [0, 0, 0, 0], single1: [1, 1, 1, 1], four: [0, 1, 2, 3],
};

const MEM_SIZE = 256 + 4096 + 32; // OAM, VRAM, palette
const REG_SIZE = 17;
export const PPU_STATE_SIZE = MEM_SIZE + REG_SIZE + BG_STATE_SIZE + SPRITE_STATE_SIZE;

export class Ppu implements FetchBus {
  readonly oam = new Uint8Array(256);
  readonly vram = new Uint8Array(4096); // 2 KB of console VRAM, doubled so four-screen boards work
  readonly palette = new Uint8Array(32);
  readonly framebuffer = new Uint32Array(WIDTH * HEIGHT); // ABGR
  /** Set when the beam wraps from the pre-render line to line 0 (the picture is complete); the caller clears it. */
  frameReady = false;
  line = 0;
  dot = 0;
  ctrl = 0;
  mask = 0;
  private colourMask = 0x3f; // $30 in greyscale mode (PPUMASK bit 0). src: ppu.md §8
  private status = 0; // bits 7-5 of $2002
  private oddFrame = false;
  private oamAddr = 0;
  private readBuf = 0;
  private latch = 0; // the PPU's own data bus (open bus for write-only registers)
  private suppressVbl = false; // $2002 was read one dot before the flag would be set
  private skipDot = false; // this pre-render line ends at dot 339 (odd frame, rendering on at dot 338)
  private readonly scroll = new Scroll();
  private readonly bg = new Background();
  private readonly sprites = new Sprites(this.oam);
  private mapper!: Mapper;
  // A12 (bit 12 of the pattern-bus address) watcher for the cartridge. `dotClock` counts every dot; the mapper is
  // told about a rise only when A12 had been low for at least `a12MinLow` dots. src: cartridges-mappers.md §8
  private dotClock = 0;
  private a12High = false;
  private a12LowAt = 0; // dotClock when A12 last went low
  private readonly a12MinLow: number;
  private readonly dotsPerLine: number;
  private readonly scanlines: number;
  private readonly vblankLine: number;
  private readonly preRender: number;
  private readonly oddSkipDot: number;
  private readonly lastDot: number;
  private readonly oddFrameSkip: boolean;

  constructor(mapper: Mapper, region: RegionTiming, private readonly onNmi: () => void) {
    this.attach(mapper);
    this.dotsPerLine = region.dotsPerLine;
    this.scanlines = region.scanlines;
    this.vblankLine = region.vblankLine;
    this.preRender = region.scanlines - 1; // src: ppu.md §3 (the last line, "-1")
    this.oddSkipDot = region.dotsPerLine - 3; // dot 338: see tick()
    this.lastDot = region.dotsPerLine - 1; // (339, 261) -> (0, 0) skips dot 340. src: ppu.md §3 "Odd frame skip"
    this.oddFrameSkip = region.oddFrameSkip;
    // src: cartridges-mappers.md §8 / https://www.nesdev.org/wiki/MMC3#IRQ_Specifics: the MMC3 ignores a rise unless
    // A12 was low for three falling edges of M2, i.e. about three CPU cycles.
    this.a12MinLow = A12_FILTER_CPU_CYCLES * (region.cpuDivider / region.ppuDivider);
    this.a12LowAt = -this.a12MinLow;
  }

  /** Plugs in the cartridge (load, hard reset). */
  attach(mapper: Mapper): void {
    this.mapper = mapper;
  }

  /** The pattern bus carries `addr`: tell the cartridge when A12 makes a rise that survived the low-time filter. */
  private watchA12(addr: number): void {
    const high = (addr & 0x1000) !== 0;
    if (high === this.a12High) return;
    this.a12High = high;
    if (!high) this.a12LowAt = this.dotClock;
    else if (this.dotClock - this.a12LowAt >= this.a12MinLow) this.mapper.onA12Rise?.();
  }

  /** /NMI is pulled low exactly while the vblank flag and PPUCTRL bit 7 are both set. src: ppu.md §4 */
  nmiAsserted(): boolean {
    return (this.status & STATUS_VBLANK) !== 0 && (this.ctrl & CTRL_NMI) !== 0;
  }

  // ---- the dot clock ---------------------------------------------------------------------------------

  /** One PPU dot: advance the beam, then do that dot's work. */
  tick(): void {
    this.dotClock++;
    let dot = this.dot + 1;
    let line = this.line;
    if (dot === this.dotsPerLine || (dot === this.lastDot && this.skipDot)) {
      dot = 0;
      this.skipDot = false;
      if (++line === this.scanlines) { line = 0; this.oddFrame = !this.oddFrame; this.frameReady = true; }
      this.line = line;
    }
    this.dot = dot;
    const rendering = (this.mask & MASK_RENDER) !== 0;
    if (line < HEIGHT) {
      if (rendering) this.renderDot(dot, true);
      else if (dot >= 1 && dot <= BG_LAST) this.blankPixel(dot - 1);
    } else if (line === this.vblankLine) {
      if (dot === 1) {
        // Flag set at (vblankLine, 1) unless a $2002 read on the dot before suppressed it. src: ppu.md §4
        if (!this.suppressVbl) {
          this.status |= STATUS_VBLANK;
          if (this.ctrl & CTRL_NMI) this.onNmi();
        }
        this.suppressVbl = false;
      }
    } else if (line === this.preRender) {
      if (dot === 1) this.status = 0; // vblank, sprite 0 and overflow all clear. src: ppu.md §1 PPUSTATUS
      // Odd frames with rendering on drop the line's last dot: (339, pre-render) -> (0, 0). What counts is
      // rendering as seen on dot 338, so a $2001 write the CPU makes on 339 is already too late. That dot
      // is the one 10-even_odd_timing accepts with this bus's 2/1 CPU-PPU split: deciding on 337 fails #2
      // ("skipped too soon, relative to enabling BG"), on 339 fails #3 ("too late").
      // src: ppu.md §3 "Odd frame skip", https://www.nesdev.org/wiki/PPU_frame_timing#Even/Odd_Frames
      if (dot === this.oddSkipDot) this.skipDot = rendering && this.oddFrame && this.oddFrameSkip;
      if (rendering) {
        this.renderDot(dot, false);
        if (dot >= COPY_Y_FIRST && dot <= COPY_Y_LAST) this.scroll.copyY();
      }
    }
  }

  /** A visible or pre-render line's dot with rendering on: draw (dot d shows pixel d-1), then fetch.
   * src: ppu.md §3 dot table; background.ts for why pixels and fetches line up */
  private renderDot(dot: number, visible: boolean): void {
    const bg = this.bg;
    if (dot === 0) return; // idle
    if (dot <= BG_LAST) {
      if (visible) {
        this.pixel(dot - 1);
        if (dot >= EVAL_CLEARED && this.sprites.evaluate(dot, this.line, this.ctrl)) this.status |= STATUS_OVERFLOW;
      }
      bg.step(dot, this.scroll, this.ctrl, this);
      if (dot === BG_LAST) this.scroll.incY();
    } else if (dot <= SPRITE_LAST) {
      if (dot === SPRITE_FIRST) this.scroll.copyX();
      this.oamAddr = 0; // src: ppu.md §1 OAMADDR ("forced to 0 during dots 257-320")
      this.sprites.fetch(dot, this.line, this.ctrl, this.scroll.v, !visible, this);
    } else if (dot <= PREFETCH_LAST) {
      bg.step(dot, this.scroll, this.ctrl, this);
    } else if (dot === PREFETCH_LAST + 1) {
      bg.dummyFetch(this.scroll, this);
    } else if (dot === PREFETCH_LAST + 3) {
      bg.dummyFetch(this.scroll, this);
    }
  }

  /** One pixel into the framebuffer: background and sprite pixels (each masked in the left 8 columns by its
   * PPUMASK bit), the priority mux, and sprite 0 hit.
   * src: ppu.md §5 (priority, "Sprite 0 hit" exclusions), §6 (mux, left-column mask), §8 (greyscale);
   * https://www.nesdev.org/wiki/PPU_rendering#Drawing_overview (priority multiplexer decision table),
   * https://www.nesdev.org/wiki/PPU_OAM#Sprite_0_hits */
  private pixel(x: number): void {
    const m = this.mask;
    let p = 0;
    if ((m & MASK_BG) !== 0 && (x >= 8 || (m & MASK_BG_LEFT) !== 0)) p = this.bg.pixel(x, this.scroll.x);
    if ((m & MASK_SPRITES) !== 0 && (x >= 8 || (m & MASK_SPRITE_LEFT) !== 0)) {
      const s = this.sprites.pixel(x);
      if (s !== 0) {
        if (p === 0) p = s & 0x1f;
        else {
          // Both opaque. Hit needs both layers drawn here (already true), and never at x = 255.
          if ((s & SPR_ZERO) !== 0 && x !== 255) this.status |= STATUS_SPRITE0;
          if ((s & SPR_BEHIND) === 0) p = s & 0x1f;
        }
      }
    }
    this.framebuffer[this.line * WIDTH + x] = PALETTE_ABGR[this.palette[p] & this.colourMask];
  }

  /** Rendering off: the backdrop, unless v points into palette RAM ("backdrop override"). src: ppu.md §6 */
  private blankPixel(x: number): void {
    const v = this.scroll.v;
    const i = (v & 0x3f00) === 0x3f00 ? paletteIndex(v) : 0;
    this.framebuffer[this.line * WIDTH + x] = PALETTE_ABGR[this.palette[i] & this.colourMask];
  }

  // ---- CPU side: $2000-$2007 ---------------------------------------------------------------------------

  cpuRead(reg: number): number {
    switch (reg & 7) {
      case 2: { // src: ppu.md §1 PPUSTATUS, §4 (the read races the flag set)
        const out = this.status | (this.latch & 0x1f);
        this.status &= ~STATUS_VBLANK;
        this.scroll.w = false;
        if (this.line === this.vblankLine && this.dot === 0) this.suppressVbl = true;
        return (this.latch = out);
      }
      case 4: { // attribute bytes' bits 2-4 read back 0. src: ppu.md §5 OAM byte 2
        const v = this.oam[this.oamAddr];
        return (this.latch = (this.oamAddr & 3) === 2 ? v & 0xe3 : v);
      }
      case 7: { // src: ppu.md §1 "PPUDATA $2007 and the read buffer"
        const a = this.scroll.v & 0x3fff;
        let out: number;
        if (a >= 0x3f00) { // palette: immediate, top 2 bits open bus; the buffer gets the nametable underneath
          out = (this.latch & 0xc0) | (this.palette[paletteIndex(a)] & this.colourMask);
          this.readBuf = this.nametable(a & 0x2fff);
        } else {
          out = this.readBuf;
          this.readBuf = a < 0x2000 ? this.pattern(a) : this.nametable(a);
          if (a >= 0x2000 && !this.renderingNow()) this.watchA12(a); // the address sits on the bus
        }
        this.advance();
        return (this.latch = out);
      }
      default: return this.latch; // write-only registers
    }
  }

  cpuWrite(reg: number, v: number): void {
    this.latch = v;
    switch (reg & 7) {
      case 0: {
        const was = this.nmiAsserted();
        this.ctrl = v;
        this.scroll.writeCtrl(v);
        if (!was && this.nmiAsserted()) this.onNmi(); // enabling NMI inside vblank: a new edge. src: ppu.md §4
        break;
      }
      case 1: this.setMask(v); break;
      case 3: this.oamAddr = v; break;
      case 4:
        // While rendering, OAMDATA writes do not reach OAM, and the address takes a glitchy increment that
        // bumps only its high 6 bits (the sprite number n), i.e. +4. src: ppu.md §1 OAMADDR/OAMDATA;
        // https://www.nesdev.org/wiki/PPU_registers#OAMDATA_-_Sprite_RAM_data_($2004_read/write)
        if (this.renderingNow()) this.oamAddr = (this.oamAddr + 4) & 0xff;
        else { this.oam[this.oamAddr] = v; this.oamAddr = (this.oamAddr + 1) & 0xff; }
        break;
      case 5: this.scroll.writeScroll(v); break;
      case 6:
        this.scroll.writeAddr(v);
        // The second write puts v on the address bus; with rendering off that can raise A12.
        // src: https://www.nesdev.org/wiki/MMC3#IRQ_Specifics (the mmc3 tests clock the counter this way)
        if (!this.scroll.w && !this.renderingNow()) this.watchA12(this.scroll.v);
        break;
      case 7: {
        const a = this.scroll.v & 0x3fff;
        if (!this.renderingNow()) this.watchA12(a);
        if (a < 0x2000) this.mapper.ppuWrite(a, v);
        else if (a < 0x3f00) this.vram[this.nameIndex(a)] = v;
        else this.palette[paletteIndex(a)] = v & 0x3f; // 6-bit entries. src: ppu.md §8
        this.advance();
        break;
      }
    }
  }

  private setMask(v: number): void {
    this.mask = v;
    this.colourMask = v & MASK_GREY ? 0x30 : 0x3f;
  }

  /** Rendering enabled and the beam on a line that fetches (visible or pre-render). */
  private renderingNow(): boolean {
    return (this.mask & MASK_RENDER) !== 0 && (this.line < HEIGHT || this.line === this.preRender);
  }

  /** v after a $2007 access: +1 or +32, except while rendering, where it bumps coarse X and Y instead.
   * src: ppu.md §1 PPUDATA ("$2007 accesses corrupt scrolling") */
  private advance(): void {
    const s = this.scroll;
    if (this.renderingNow()) { s.incX(); s.incY(); }
    else {
      s.v = (s.v + (this.ctrl & CTRL_INC32 ? 32 : 1)) & 0x7fff;
      this.watchA12(s.v); // the incremented address goes onto the bus: $0FFF -> $1000 raises A12.
      // src: https://www.nesdev.org/wiki/MMC3#IRQ_Specifics (mmc3_test_2 3-A12_clocking checks this)
    }
  }

  // ---- PPU memory --------------------------------------------------------------------------------------

  /** $2000-$3EFF (the caller has masked to 14 bits): nametable RAM. */
  nametable(addr: number): number {
    return this.vram[this.nameIndex(addr)];
  }

  /** $0000-$1FFF: the cartridge's pattern tables. Every such access feeds the A12 watcher (MMC3). */
  pattern(addr: number): number {
    this.watchA12(addr);
    return this.mapper.ppuRead(addr);
  }

  /** Side-effect-free PPU bus read, for debug views and tests. */
  peek(addr: number): number {
    addr &= 0x3fff;
    if (addr < 0x2000) return this.mapper.ppuRead(addr);
    if (addr < 0x3f00) return this.vram[this.nameIndex(addr)];
    return this.palette[paletteIndex(addr)];
  }

  /** Side-effect-free PPU bus write, for the debugger's memory editor (no address register, no A12 watcher). */
  poke(addr: number, v: number): void {
    addr &= 0x3fff;
    if (addr < 0x2000) this.mapper.ppuWrite(addr, v);
    else if (addr < 0x3f00) this.vram[this.nameIndex(addr)] = v;
    else this.palette[paletteIndex(addr)] = v & 0x3f;
  }

  /** Four logical nametables onto console VRAM. src: memory-map.md §3 (vertical = [0,1,0,1], horizontal = [0,0,1,1]) */
  private nameIndex(addr: number): number {
    return (NAMETABLE_BANK[this.mapper.mirroring()][(addr >> 10) & 3] << 10) | (addr & 0x3ff);
  }

  // ---- reset and save states ---------------------------------------------------------------------------

  /** Reset button: registers clear, memories survive. src: https://www.nesdev.org/wiki/PPU_power_up_state */
  softReset(): void {
    this.ctrl = 0;
    this.setMask(0);
    this.scroll.w = false;
    this.scroll.t = 0;
    this.scroll.x = 0;
    this.readBuf = 0;
    this.oddFrame = false;
  }

  powerOn(): void {
    this.oam.fill(0); this.vram.fill(0); this.palette.fill(0);
    this.framebuffer.fill(PALETTE_ABGR[0]);
    this.line = this.dot = 0;
    this.status = this.oamAddr = this.latch = 0;
    this.scroll.v = 0;
    this.frameReady = this.suppressVbl = this.skipDot = false;
    this.a12High = false;
    this.a12LowAt = this.dotClock - this.a12MinLow;
    this.bg.reset();
    this.sprites.reset();
    this.softReset();
  }

  serialize(): Uint8Array {
    const out = new Uint8Array(PPU_STATE_SIZE);
    out.set(this.oam, 0); out.set(this.vram, 256); out.set(this.palette, 256 + 4096);
    const d = new DataView(out.buffer, MEM_SIZE, REG_SIZE);
    const s = this.scroll;
    d.setUint16(0, this.line, true); d.setUint16(2, this.dot, true);
    d.setUint16(4, s.v, true); d.setUint16(6, s.t, true); d.setUint8(8, s.x);
    d.setUint8(9, (+s.w) | (+this.oddFrame << 1) | (+this.suppressVbl << 2) | (+this.skipDot << 3) | (+this.frameReady << 4) | (+this.a12High << 5));
    d.setUint8(16, Math.min(255, this.dotClock - this.a12LowAt));
    d.setUint8(10, this.ctrl); d.setUint8(11, this.mask); d.setUint8(12, this.status); d.setUint8(13, this.oamAddr);
    d.setUint8(14, this.readBuf); d.setUint8(15, this.latch);
    this.bg.save(out, MEM_SIZE + REG_SIZE);
    this.sprites.save(out, MEM_SIZE + REG_SIZE + BG_STATE_SIZE);
    return out;
  }

  deserialize(data: Uint8Array): void {
    if (data.length !== PPU_STATE_SIZE) throw new Error(`PPU state must be ${PPU_STATE_SIZE} bytes, got ${data.length}`);
    this.oam.set(data.subarray(0, 256)); this.vram.set(data.subarray(256, 256 + 4096));
    this.palette.set(data.subarray(256 + 4096, MEM_SIZE));
    const d = new DataView(data.buffer, data.byteOffset + MEM_SIZE, REG_SIZE);
    const s = this.scroll;
    this.line = d.getUint16(0, true); this.dot = d.getUint16(2, true);
    s.v = d.getUint16(4, true); s.t = d.getUint16(6, true); s.x = d.getUint8(8);
    const f = d.getUint8(9);
    s.w = (f & 1) !== 0; this.oddFrame = (f & 2) !== 0; this.suppressVbl = (f & 4) !== 0;
    this.skipDot = (f & 8) !== 0; this.frameReady = (f & 16) !== 0; this.a12High = (f & 32) !== 0;
    this.a12LowAt = this.dotClock - d.getUint8(16);
    this.ctrl = d.getUint8(10); this.setMask(d.getUint8(11)); this.status = d.getUint8(12); this.oamAddr = d.getUint8(13);
    this.readBuf = d.getUint8(14); this.latch = d.getUint8(15);
    this.bg.load(data, MEM_SIZE + REG_SIZE);
    this.sprites.load(data, MEM_SIZE + REG_SIZE + BG_STATE_SIZE);
  }
}

/** $3F00-$3FFF onto the 32 palette bytes; $3F10/$14/$18/$1C alias $3F00/$04/$08/$0C. src: ppu.md §8 */
function paletteIndex(addr: number): number {
  const i = addr & 0x1f;
  return (i & 0x13) === 0x10 ? i & 0x0f : i;
}
