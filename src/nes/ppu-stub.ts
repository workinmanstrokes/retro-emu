// Stand-in for the real PPU (Task 6 replaces this file): frame timing, the vblank flag and NMI line,
// the register file, OAM and VRAM. No rendering. Timing comes from REGIONS, never literals.
// src: https://www.nesdev.org/wiki/PPU_frame_timing, docs/hardware/nes/ppu.md, docs/hardware/nes/ppu-nmi-timing.md
import { REGIONS } from '../core/region';
import type { Mirroring } from './cartridge';
import type { Mapper } from './mappers/mapper';

const R = REGIONS.ntsc;

const NAMETABLE_BANK: Record<Mirroring, readonly number[]> = { h: [0, 0, 1, 1], v: [0, 1, 0, 1], single0: [0, 0, 0, 0], single1: [1, 1, 1, 1], four: [0, 1, 2, 3] };

export class PpuStub {
  oam = new Uint8Array(256);
  vram = new Uint8Array(4096); // 2 KB of console VRAM, doubled for four-screen carts
  palette = new Uint8Array(32);
  line = 0;
  dot = 0;
  frame = 0;
  frameDone = false; // set when the beam wraps to line 0; the shell clears it
  vblank = false;
  nmiEdge = false; // NMI output went low -> high; the bus forwards it to the CPU and clears this
  ctrl = 0;
  mask = 0;
  mapper: Mapper | null = null;
  private oamAddr = 0;
  private v = 0; // PPUADDR
  private w = false; // write toggle shared by $2005/$2006
  private readBuf = 0;
  private latch = 0; // the PPU's own open-bus value

  /** Advances `n` dots. The flag is set at (vblankLine, dot 1) and cleared at (last line, dot 1).
   * An odd frame with rendering on skips one dot of the pre-render line.
   * src: https://www.nesdev.org/wiki/PPU_frame_timing, https://www.nesdev.org/wiki/NMI */
  tick(n: number): void {
    for (; n > 0; n--) {
      const last = this.line === R.scanlines - 1;
      if (++this.dot === R.dotsPerLine || (last && this.dot === R.dotsPerLine - 1 && (this.frame & 1) !== 0 && (this.mask & 0x18) !== 0)) {
        this.dot = 0;
        if (++this.line === R.scanlines) { this.line = 0; this.frame++; this.frameDone = true; }
      }
      if (this.dot === 1) {
        if (this.line === R.vblankLine) { this.vblank = true; if (this.ctrl & 0x80) this.nmiEdge = true; }
        else if (this.line === R.scanlines - 1) this.vblank = false;
      }
    }
  }

  readReg(a: number): number {
    switch (a & 7) {
      case 2: { // src: https://www.nesdev.org/wiki/PPU_registers#PPUSTATUS ; low 5 bits are the stale latch
        const v = (this.vblank ? 0x80 : 0) | (this.latch & 0x1f);
        this.vblank = false;
        this.w = false;
        return (this.latch = v);
      }
      case 4: return (this.latch = this.oam[this.oamAddr]);
      case 7: { // buffered read; palette reads are immediate. src: https://www.nesdev.org/wiki/PPU_registers#PPUDATA
        const addr = this.v & 0x3fff;
        const fresh = this.peek(addr);
        const out = addr >= 0x3f00 ? fresh : this.readBuf;
        this.readBuf = addr >= 0x3f00 ? this.peek(addr & 0x2fff) : fresh;
        this.v = (this.v + (this.ctrl & 4 ? 32 : 1)) & 0x7fff;
        return (this.latch = out);
      }
      default: return this.latch;
    }
  }

  writeReg(a: number, val: number): void {
    this.latch = val;
    switch (a & 7) {
      case 0: {
        const was = this.ctrl & 0x80;
        this.ctrl = val;
        if (!was && val & 0x80 && this.vblank) this.nmiEdge = true; // enabling NMI during vblank fires one
        break;
      }
      case 1: this.mask = val; break;
      case 3: this.oamAddr = val; break;
      case 4: this.oam[this.oamAddr] = val; this.oamAddr = (this.oamAddr + 1) & 0xff; break;
      case 5: this.w = !this.w; break;
      case 6:
        this.v = this.w ? (this.v & 0x7f00) | val : ((val & 0x3f) << 8) | (this.v & 0xff);
        this.w = !this.w;
        break;
      case 7: {
        const addr = this.v & 0x3fff;
        if (addr < 0x2000) this.mapper?.ppuWrite(addr, val);
        else if (addr < 0x3f00) this.vram[this.nameIndex(addr)] = val;
        else this.palette[this.paletteIndex(addr)] = val;
        this.v = (this.v + (this.ctrl & 4 ? 32 : 1)) & 0x7fff;
        break;
      }
    }
  }

  /** Side-effect-free PPU bus read, for debug views and tests. */
  peek(addr: number): number {
    addr &= 0x3fff;
    if (addr < 0x2000) return this.mapper?.ppuRead(addr) ?? 0;
    if (addr < 0x3f00) return this.vram[this.nameIndex(addr)];
    return this.palette[this.paletteIndex(addr)];
  }

  /** Four logical nametables onto console VRAM, by the cartridge's wiring.
   * src: docs/hardware/nes/memory-map.md §3 (vertical = [0,1,0,1], horizontal = [0,0,1,1]) */
  private nameIndex(addr: number): number {
    const table = (addr >> 10) & 3;
    const bank = NAMETABLE_BANK[this.mapper?.mirroring() ?? 'h'][table];
    return (bank << 10) | (addr & 0x3ff);
  }

  /** $3F10/$14/$18/$1C mirror $3F00/$04/$08/$0C. src: docs/hardware/nes/ppu.md §8 */
  private paletteIndex(addr: number): number {
    const i = addr & 0x1f;
    return (i & 0x13) === 0x10 ? i & 0x0f : i;
  }

  /** Reset button: registers clear, memories survive. src: https://www.nesdev.org/wiki/PPU_power_up_state */
  softReset(): void {
    this.ctrl = this.mask = 0;
    this.w = false;
    this.readBuf = 0;
    this.nmiEdge = false;
  }

  powerOn(): void {
    this.oam.fill(0); this.vram.fill(0); this.palette.fill(0);
    this.line = this.dot = this.frame = 0;
    this.frameDone = this.vblank = this.nmiEdge = false;
    this.oamAddr = this.v = this.readBuf = this.latch = 0;
    this.softReset();
  }

  serialize(): Uint8Array {
    const out = new Uint8Array(256 + 4096 + 32 + 16);
    out.set(this.oam, 0); out.set(this.vram, 256); out.set(this.palette, 4352);
    const view = new DataView(out.buffer, 4384);
    view.setUint16(0, this.line, true); view.setUint16(2, this.dot, true); view.setUint32(4, this.frame, true);
    view.setUint16(8, this.v, true);
    out[4384 + 10] = (+this.vblank) | (+this.w << 1) | (+this.nmiEdge << 2);
    out[4384 + 11] = this.readBuf;
    out[4384 + 12] = this.ctrl; out[4384 + 13] = this.mask; out[4384 + 14] = this.oamAddr;
    out[4384 + 15] = this.latch;
    return out;
  }

  deserialize(d: Uint8Array): void {
    if (d.length !== 4400) throw new Error(`PPU state must be 4400 bytes, got ${d.length}`);
    this.oam.set(d.subarray(0, 256)); this.vram.set(d.subarray(256, 4352)); this.palette.set(d.subarray(4352, 4384));
    const view = new DataView(d.buffer, d.byteOffset + 4384);
    this.line = view.getUint16(0, true); this.dot = view.getUint16(2, true); this.frame = view.getUint32(4, true);
    this.v = view.getUint16(8, true);
    this.ctrl = d[4384 + 12]; this.mask = d[4384 + 13]; this.oamAddr = d[4384 + 14];
    const f = d[4384 + 10];
    this.vblank = (f & 1) !== 0; this.w = (f & 2) !== 0; this.nmiEdge = (f & 4) !== 0;
    this.readBuf = d[4384 + 11]; this.latch = d[4384 + 15];
  }
}
