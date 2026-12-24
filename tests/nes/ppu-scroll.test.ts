// Background scrolling: the loopy v/t increments and copies, attribute quadrants, fine X, the left-8 clip
// and greyscale. Expected values: docs/hardware/nes/ppu.md §2 (v layout, increments, attribute shift),
// §6 (left-column mask), §8 (greyscale = colour & $30); https://www.nesdev.org/wiki/PPU_scrolling
import { describe, expect, test } from 'vitest';
import { REGIONS } from '../../src/core/region';
import { PALETTE_ABGR } from '../../src/nes/ppu/palette';
import { Ppu, WIDTH } from '../../src/nes/ppu/ppu';
import { Scroll } from '../../src/nes/ppu/registers';
import { poke, renderFrame, setAddr, TestMapper } from './harness';

/** v from its fields: yyy NN YYYYY XXXXX. */
const loopy = (fineY: number, nt: number, coarseY: number, coarseX: number): number =>
  (fineY << 12) | (nt << 10) | (coarseY << 5) | coarseX;

describe('Scroll increments and copies', () => {
  test('incX steps coarse X and wraps 31 -> 0 into the horizontal neighbour nametable', () => {
    const s = new Scroll();
    s.v = loopy(5, 0, 7, 30); s.incX();
    expect(s.v).toBe(loopy(5, 0, 7, 31));
    s.incX();
    expect(s.v).toBe(loopy(5, 1, 7, 0));
    s.v = loopy(0, 3, 0, 31); s.incX();
    expect(s.v).toBe(loopy(0, 2, 0, 0));
  });

  test('incY: fine Y carries into coarse Y; row 29 switches nametable, rows 30/31 wrap in place', () => {
    const s = new Scroll();
    s.v = loopy(3, 0, 4, 9); s.incY();
    expect(s.v).toBe(loopy(4, 0, 4, 9));
    s.v = loopy(7, 0, 4, 9); s.incY();
    expect(s.v).toBe(loopy(0, 0, 5, 9));
    s.v = loopy(7, 1, 29, 9); s.incY();
    expect(s.v).toBe(loopy(0, 3, 0, 9)); // nametable Y flips
    s.v = loopy(7, 2, 30, 9); s.incY();
    expect(s.v).toBe(loopy(0, 2, 31, 9)); // attribute rows: no switch
    s.v = loopy(7, 2, 31, 9); s.incY();
    expect(s.v).toBe(loopy(0, 2, 0, 9)); // 31 wraps to 0 in the same nametable
  });

  test('copyX takes nametable X and coarse X from t; copyY takes fine Y, nametable Y and coarse Y', () => {
    const s = new Scroll();
    s.t = loopy(6, 3, 21, 17);
    s.v = loopy(1, 0, 2, 3);
    s.copyX();
    expect(s.v).toBe(loopy(1, 1, 2, 17));
    s.copyY();
    expect(s.v).toBe(loopy(6, 3, 21, 17));
  });
});

/** A PPU with tile 1 = solid colour 1 and tile 2 = solid colour 2, and distinct palette entries. */
function setup(): Ppu {
  const m = new TestMapper();
  m.chr.fill(0xff, 0x10, 0x18); // tile 1 low plane
  m.chr.fill(0xff, 0x28, 0x30); // tile 2 high plane
  const p = new Ppu(m, REGIONS.ntsc, () => {});
  poke(p, 0x3f00, 0x0f, 0x16, 0x2a, 0x00, 0x00, 0x11, 0x00, 0x00, 0x00, 0x21, 0x00, 0x00, 0x00, 0x37);
  return p;
}

/** v = t = 0 with the given scroll, then rendering mask, then one full frame. */
function render(p: Ppu, scrollX: number, mask: number): Uint32Array {
  setAddr(p, 0);
  p.cpuWrite(5, scrollX); p.cpuWrite(5, 0);
  p.cpuWrite(1, mask);
  renderFrame(p);
  return p.framebuffer;
}

const at = (fb: Uint32Array, x: number, y: number): number => fb[y * WIDTH + x];

describe('background rendering', () => {
  test('attribute byte quadrants: bits 1-0 top-left, 3-2 top-right, 5-4 bottom-left, 7-6 bottom-right', () => {
    const p = setup();
    for (const [x, y] of [[0, 0], [2, 0], [0, 2], [2, 2]]) poke(p, 0x2000 + y * 32 + x, 1);
    poke(p, 0x23c0, 0b11_10_01_00);
    const fb = render(p, 0, 0x0a);
    expect(at(fb, 0, 0)).toBe(PALETTE_ABGR[0x16]); // palette 0 colour 1
    expect(at(fb, 16, 0)).toBe(PALETTE_ABGR[0x11]); // palette 1
    expect(at(fb, 0, 16)).toBe(PALETTE_ABGR[0x21]); // palette 2
    expect(at(fb, 16, 16)).toBe(PALETTE_ABGR[0x37]); // palette 3
    expect(at(fb, 8, 0)).toBe(PALETTE_ABGR[0x0f]); // tile 0: transparent -> backdrop
  });

  test('fine X = 3 shifts a two-tile row left by 3 pixels', () => {
    const p = setup();
    poke(p, 0x2000, 1, 2);
    const fb = render(p, 3, 0x0a);
    const row = (y: number): number[] => Array.from({ length: 16 }, (_, x) => at(fb, x, y));
    const c1 = PALETTE_ABGR[0x16], c2 = PALETTE_ABGR[0x2a], bd = PALETTE_ABGR[0x0f];
    const want = [...Array(5).fill(c1), ...Array(8).fill(c2), ...Array(3).fill(bd)];
    expect(row(0)).toEqual(want);
    expect(row(7)).toEqual(want);
    expect(at(fb, 0, 8)).toBe(bd); // row 1 of the nametable is tile 0
  });

  test('left-8 clip: PPUMASK bit 1 clear shows the backdrop in columns 0-7', () => {
    const p = setup();
    poke(p, 0x2000, 1, 2);
    const fb = render(p, 3, 0x08);
    for (let x = 0; x < 8; x++) expect(at(fb, x, 0)).toBe(PALETTE_ABGR[0x0f]);
    expect(at(fb, 8, 0)).toBe(PALETTE_ABGR[0x2a]);
    expect(at(fb, 12, 0)).toBe(PALETTE_ABGR[0x2a]);
  });

  test('greyscale (PPUMASK bit 0) ANDs every colour with $30', () => {
    const p = setup();
    poke(p, 0x2000, 1, 2);
    const fb = render(p, 0, 0x0b);
    expect(at(fb, 0, 0)).toBe(PALETTE_ABGR[0x16 & 0x30]);
    expect(at(fb, 8, 0)).toBe(PALETTE_ABGR[0x2a & 0x30]);
    expect(at(fb, 16, 0)).toBe(PALETTE_ABGR[0x0f & 0x30]);
  });
});
