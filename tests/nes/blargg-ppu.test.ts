// The PPU: blargg's ppu_vbl_nmi suite through the real bus, plus register-level unit tests.
// Expected results: docs/hardware/nes/ppu.md §4 and docs/hardware/nes/ppu-nmi-timing.md.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { REGIONS } from '../../src/core/region';
import { Ppu } from '../../src/nes/ppu/ppu';
import { ROM_DIR, renderFrame, runBlargg, setAddr, TestMapper } from './harness';

const singles = (dir: string): string[] =>
  readdirSync(join(ROM_DIR, dir)).filter((f) => f.endsWith('.nes')).sort().map((f) => `${dir}/${f}`);

describe('ppu_vbl_nmi', () => {
  for (const f of singles('ppu_vbl_nmi/rom_singles')) {
    test(f, () => {
      const r = runBlargg(f);
      expect(r, r.text).toMatchObject({ status: 0 });
    }, 60_000);
  }
});

describe('Ppu registers', () => {
  test('$2007 reads go through the read buffer; palette reads are immediate', () => {
    const m = new TestMapper();
    const p = new Ppu(m, REGIONS.ntsc, () => {});
    setAddr(p, 0x2400);
    for (const v of [0x11, 0x22, 0x33]) p.cpuWrite(7, v);
    setAddr(p, 0x2400);
    expect(p.cpuRead(7)).toBe(0); // stale buffer (power-up 0)
    expect(p.cpuRead(7)).toBe(0x11);
    expect(p.cpuRead(7)).toBe(0x22);
    expect(p.cpuRead(7)).toBe(0x33);

    // Palette: immediate, and the buffer is filled from the nametable "underneath" ($3F01 -> $2F01).
    setAddr(p, 0x2f01); p.cpuWrite(7, 0x5a);
    setAddr(p, 0x3f01); p.cpuWrite(7, 0x2c);
    setAddr(p, 0x3f01);
    expect(p.cpuRead(7) & 0x3f).toBe(0x2c);
    setAddr(p, 0x2000);
    expect(p.cpuRead(7)).toBe(0x5a); // the buffer the palette read left behind
  });

  test('palette $3F10/$14/$18/$1C mirror $3F00/$04/$08/$0C; others do not', () => {
    const p = new Ppu(new TestMapper(), REGIONS.ntsc, () => {});
    for (const [w, r] of [[0x3f10, 0x3f00], [0x3f14, 0x3f04], [0x3f18, 0x3f08], [0x3f1c, 0x3f0c], [0x3f04, 0x3f14]]) {
      setAddr(p, w); p.cpuWrite(7, (w & 0x1f) + 1);
      setAddr(p, r);
      expect(p.cpuRead(7) & 0x3f).toBe((w & 0x1f) + 1);
    }
    setAddr(p, 0x3f11); p.cpuWrite(7, 0x07);
    setAddr(p, 0x3f01); p.cpuWrite(7, 0x09);
    setAddr(p, 0x3f11);
    expect(p.cpuRead(7) & 0x3f).toBe(0x07);
    setAddr(p, 0x3f21); // $3F20-$3FFF mirror $3F00-$3F1F
    expect(p.cpuRead(7) & 0x3f).toBe(0x09);
  });

  test('$2007 increments by 1 or 32 (PPUCTRL bit 2); $2002 resets the write toggle', () => {
    const p = new Ppu(new TestMapper(), REGIONS.ntsc, () => {});
    p.cpuWrite(0, 0x04);
    setAddr(p, 0x2000);
    p.cpuWrite(7, 1); p.cpuWrite(7, 2);
    p.cpuWrite(0, 0);
    p.cpuWrite(6, 0x21); // first write, then $2002 resets w
    p.cpuRead(2);
    setAddr(p, 0x2020);
    p.cpuRead(7);
    expect(p.cpuRead(7)).toBe(2);
  });

  test('a frame is scanlines x dots with rendering off, and frameReady is set once per frame', () => {
    const p = new Ppu(new TestMapper(), REGIONS.ntsc, () => {});
    let dots = 0;
    while (!p.frameReady) { p.tick(); dots++; }
    p.frameReady = false;
    let dots2 = 0;
    while (!p.frameReady) { p.tick(); dots2++; }
    expect(dots2).toBe(REGIONS.ntsc.scanlines * REGIONS.ntsc.dotsPerLine);
    expect(dots).toBeGreaterThan(0);
  });

  test('vblank sets at (vblankLine, 1), NMI fires only when enabled, and $2002 reads clear it', () => {
    let nmis = 0;
    const p = new Ppu(new TestMapper(), REGIONS.ntsc, () => { nmis++; });
    p.cpuWrite(0, 0x80);
    while (!(p.line === REGIONS.ntsc.vblankLine && p.dot === 1)) p.tick();
    expect(nmis).toBe(1);
    expect(p.cpuRead(2) & 0x80).toBe(0x80);
    expect(p.cpuRead(2) & 0x80).toBe(0);
  });

  test('background: a tile pixel lands in the framebuffer in the palette colour', () => {
    const m = new TestMapper();
    const p = new Ppu(m, REGIONS.ntsc, () => {});
    m.chr.fill(0xff, 16, 24); // tile 1, low plane all set -> pixel value 1
    setAddr(p, 0x2000); p.cpuWrite(7, 0x01); // nametable (0,0) = tile 1
    setAddr(p, 0x3f00); p.cpuWrite(7, 0x0f); p.cpuWrite(7, 0x30); // backdrop black, bg colour 1 white
    p.cpuWrite(6, 0); p.cpuWrite(6, 0); // v = t = 0
    p.cpuWrite(5, 0); p.cpuWrite(5, 0);
    p.cpuWrite(1, 0x0a); // background on, left column shown
    // Run to the end of the next full frame (the first may start mid-frame).
    for (let i = 0; i < 2; i++) { p.frameReady = false; while (!p.frameReady) p.tick(); }
    const fb = p.framebuffer;
    expect(fb[0]).toBe(fb[7]);
    expect(fb[0]).not.toBe(fb[8]); // tile (1,0) is tile 0: transparent -> backdrop
    expect(fb[8]).toBe(fb[255]);
    expect(fb[0] >>> 24).toBe(0xff);
  });

  test('A12 rises reach the mapper once per line with sprites at $1000, filtered by the low time', () => {
    const m = new TestMapper();
    const p = new Ppu(m, REGIONS.ntsc, () => {});
    p.cpuWrite(0, 0x08); // sprite pattern table $1000, background $0000
    p.cpuWrite(1, 0x18); // background and sprites on
    renderFrame(p);
    m.rises = 0;
    p.frameReady = false;
    while (!p.frameReady) p.tick(); // one whole frame, from (0, 0)
    expect(m.rises).toBe(241); // every line that fetches sprites: 240 visible + the pre-render line
  });

  test('A12 toggled through $2006 counts only after enough low time', () => {
    const m = new TestMapper();
    const p = new Ppu(m, REGIONS.ntsc, () => {});
    setAddr(p, 0x1000); // A12 high (rises from the long-low power-on state)
    expect(m.rises).toBe(1);
    setAddr(p, 0x0000);
    for (let i = 0; i < 20; i++) p.tick(); // low for 20 dots: enough
    setAddr(p, 0x1000);
    expect(m.rises).toBe(2);
    setAddr(p, 0x0000);
    for (let i = 0; i < 4; i++) p.tick(); // low for 4 dots: a glitch, filtered
    setAddr(p, 0x1000);
    expect(m.rises).toBe(2);
  });

  test('serialize/deserialize round-trips', () => {
    const p = new Ppu(new TestMapper(), REGIONS.ntsc, () => {});
    setAddr(p, 0x2123); p.cpuWrite(7, 0x42);
    for (let i = 0; i < 12345; i++) p.tick();
    const s = p.serialize();
    const q = new Ppu(new TestMapper(), REGIONS.ntsc, () => {});
    q.deserialize(s);
    expect({ line: q.line, dot: q.dot }).toEqual({ line: p.line, dot: p.dot });
    expect(Array.from(q.serialize())).toEqual(Array.from(s));
  });
});
