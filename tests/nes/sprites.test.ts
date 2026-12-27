// Sprites: blargg's 2005 sprite_hit and sprite_overflow suites (they report only on screen, as ASCII tile
// indices in nametable $2000), then unit tests of the sprite pipeline through the Ppu's registers.
// Expected results: docs/hardware/nes/ppu.md §1 (OAMDATA), §3 (dot table), §5-6, and each suite's readme.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { REGIONS } from '../../src/core/region';
import { Nes } from '../../src/nes/nes';
import { PALETTE_ABGR } from '../../src/nes/ppu/palette';
import { Ppu, WIDTH } from '../../src/nes/ppu/ppu';
import { loadTestRom, poke, renderFrame, ROM_DIR, runTo, screenText, setAddr, TestMapper } from './harness';

const roms = (dir: string): string[] =>
  readdirSync(join(ROM_DIR, dir)).filter((f) => f.endsWith('.nes')).sort().map((f) => `${dir}/${f}`);

function run(file: string, frames = 120): string {
  const nes = new Nes();
  const r = nes.load(loadTestRom(file));
  if (!r.ok) throw new Error(r.error);
  for (let f = 0; f < frames; f++) nes.runFrame();
  return screenText(nes);
}

describe('sprite_hit_tests_2005.10.05', () => {
  for (const f of roms('sprite_hit_tests_2005.10.05')) {
    test(f, () => {
      const s = run(f);
      expect(s, s).toMatch(/PASSED/);
    }, 30_000);
  }
});

// The readme: "THE TESTS MUST BE RUN (*AND* *PASS*) IN ORDER"; `roms` sorts them 1-5 and a file's tests run in order.
describe('sprite_overflow_tests', () => {
  for (const f of roms('sprite_overflow_tests')) {
    test(f, () => {
      const s = run(f);
      expect(s, s).toMatch(/PASSED/);
    }, 30_000);
  }
});

// ---- unit tests -------------------------------------------------------------------------------------------

const BD = 0x0f, BG1 = 0x16, S0C1 = 0x21, S0C2 = 0x22, S1C1 = 0x2b;

/** CHR: tile 1 solid colour 1; tile 2 one pixel (top-left, colour 1); 8x16 pair at $1020/$1030 = colour 1
 * over colour 2. OAM all $FF (every sprite hidden), palettes distinct. */
function setup(m = new TestMapper()): Ppu {
  m.chr.fill(0xff, 0x10, 0x18);
  m.chr[0x20] = 0x80;
  m.chr.fill(0xff, 0x1020, 0x1028);
  m.chr.fill(0xff, 0x1038, 0x1040);
  const p = new Ppu(m, REGIONS.ntsc, () => {});
  p.oam.fill(0xff);
  poke(p, 0x3f00, BD, BG1);
  poke(p, 0x3f11, S0C1, S0C2, 0x00, 0x00, S1C1);
  return p;
}

function sprite(p: Ppu, n: number, y: number, tile: number, attr: number, x: number): void {
  p.cpuWrite(3, n * 4);
  for (const b of [y, tile, attr, x]) p.cpuWrite(4, b);
}

function frame(p: Ppu, mask = 0x1e, ctrl = 0): Uint32Array {
  setAddr(p, 0); p.cpuWrite(5, 0); p.cpuWrite(5, 0);
  p.cpuWrite(0, ctrl); p.cpuWrite(1, mask);
  renderFrame(p);
  return p.framebuffer;
}

const at = (fb: Uint32Array, x: number, y: number): number => fb[y * WIDTH + x];
const C = (c: number): number => PALETTE_ABGR[c];

describe('sprite rendering', () => {
  test('an 8x8 sprite covers lines Y+1..Y+8 from X; the lower OAM index wins an overlap', () => {
    const p = setup();
    sprite(p, 0, 9, 1, 0, 20);
    sprite(p, 1, 9, 1, 1, 24);
    const fb = frame(p);
    expect([at(fb, 20, 9), at(fb, 20, 10), at(fb, 27, 17), at(fb, 20, 18), at(fb, 19, 10)])
      .toEqual([C(BD), C(S0C1), C(S0C1), C(BD), C(BD)]);
    expect(at(fb, 24, 10)).toBe(C(S0C1)); // sprite 0 over sprite 1
    expect(at(fb, 31, 10)).toBe(C(S1C1));
  });

  test('horizontal, vertical and both flips move a single corner pixel', () => {
    const p = setup();
    sprite(p, 0, 9, 2, 0x00, 40);
    sprite(p, 1, 9, 2, 0x40, 60);
    sprite(p, 2, 9, 2, 0x80, 80);
    sprite(p, 3, 9, 2, 0xc0, 100);
    const fb = frame(p);
    expect([at(fb, 40, 10), at(fb, 67, 10), at(fb, 80, 17), at(fb, 107, 17)]).toEqual(Array(4).fill(C(S0C1)));
    expect([at(fb, 60, 10), at(fb, 80, 10), at(fb, 100, 10)]).toEqual(Array(3).fill(C(BD)));
  });

  test('priority: behind-background shows only over transparent background; the priority quirk', () => {
    const p = setup();
    poke(p, 0x2000 + 32 + 4, 1); // background tile at pixels (32-39, 8-15)
    sprite(p, 0, 7, 1, 0x20, 32); // behind, wins the sprite mux, then loses to the background
    sprite(p, 1, 7, 1, 0x01, 32); // in front, but hidden by sprite 0
    sprite(p, 2, 7, 1, 0x20, 100); // behind, over transparent background
    sprite(p, 3, 7, 1, 0x00, 36); // in front: drawn over the background where sprite 0 is not
    const fb = frame(p);
    expect(at(fb, 32, 8)).toBe(C(BG1));
    expect(at(fb, 100, 8)).toBe(C(S0C1));
    expect(at(fb, 40, 8)).toBe(C(S0C1)); // sprite 3's pixels right of the background tile
    expect(at(fb, 39, 8)).toBe(C(BG1)); // sprite 0 (behind) still owns x 32-39
  });

  test('8x16: tile bit 0 picks the table, the pair stacks, vertical flip swaps the halves', () => {
    const p = setup();
    sprite(p, 0, 19, 0x03, 0x00, 40);
    sprite(p, 1, 19, 0x03, 0x80, 60);
    const fb = frame(p, 0x1e, 0x20);
    expect([at(fb, 40, 20), at(fb, 40, 27), at(fb, 40, 28), at(fb, 40, 35), at(fb, 40, 36)])
      .toEqual([C(S0C1), C(S0C1), C(S0C2), C(S0C2), C(BD)]);
    expect([at(fb, 60, 20), at(fb, 60, 27), at(fb, 60, 28), at(fb, 60, 35)])
      .toEqual([C(S0C2), C(S0C2), C(S0C1), C(S0C1)]);
  });

  test('sprites never appear on line 0, and the left-8 sprite clip hides x 0-7', () => {
    const p = setup();
    sprite(p, 0, 235, 1, 0, 50); // found by line 239's evaluation; the pre-render fetch must not draw it
    sprite(p, 1, 30, 1, 0, 4);
    const fb = frame(p, 0x1a);
    expect([at(fb, 50, 239), at(fb, 50, 0)]).toEqual([C(S0C1), C(BD)]);
    expect([at(fb, 7, 31), at(fb, 8, 31)]).toEqual([C(BD), C(S0C1)]);
  });
});

/** Overflow flag after a frame, read at line 240 (it clears at pre-render dot 1). */
function overflow(p: Ppu, ctrl = 0): boolean {
  frame(p, 0x18, ctrl);
  runTo(p, 240, 0);
  return (p.cpuRead(2) & 0x20) !== 0;
}

describe('sprite evaluation and overflow', () => {
  test('9 sprites on a line set the flag, 8 do not', () => {
    const p = setup();
    for (let n = 0; n < 8; n++) sprite(p, n, 50, 1, 0, n * 8);
    expect(overflow(p)).toBe(false);
    sprite(p, 8, 50, 1, 0, 200);
    expect(overflow(p)).toBe(true);
  });

  test('the diagonal bug: after a miss the next sprite\'s tile byte is read as Y', () => {
    const p = setup();
    for (let n = 0; n < 8; n++) sprite(p, n, 50, 1, 0, 0);
    sprite(p, 9, 50, 0xff, 0, 0); // a real 9th sprite on the line, but its tile byte is what is checked
    expect(overflow(p)).toBe(false); // false negative
    sprite(p, 9, 0xff, 50, 0, 0);
    expect(overflow(p)).toBe(true); // false positive: tile byte 50 "in range"
  });

  test('8x16 height counts for range: Y = 40 reaches line 55 only in 8x16 mode', () => {
    const p = setup();
    for (let n = 0; n < 8; n++) sprite(p, n, 55, 1, 0, 0);
    sprite(p, 8, 40, 1, 0, 0);
    expect(overflow(p)).toBe(false);
    expect(overflow(p, 0x20)).toBe(true);
  });
});

describe('sprite fetch timing and OAMDATA', () => {
  test('each slot: garbage nametable reads on phases 0 and 2, pattern reads on 4 and 6 (dots 261, 263, ...)', () => {
    const m = new TestMapper();
    const p = setup(m);
    sprite(p, 0, 9, 1, 0, 0);
    frame(p);
    runTo(p, 10, 0);
    const nt: number[] = [], pat: number[] = [];
    const spy = vi.spyOn(p, 'nametable');
    spy.mockImplementation(function (this: Ppu) { if (p.dot >= 257 && p.dot <= 320) nt.push(p.dot); return 0; });
    const read = m.ppuRead.bind(m);
    m.ppuRead = (a: number): number => { if (p.dot >= 257 && p.dot <= 320) pat.push(p.dot); return read(a); };
    runTo(p, 11, 0);
    const slots = [0, 1, 2, 3, 4, 5, 6, 7].map((s) => 257 + 8 * s);
    expect(nt).toEqual(slots.flatMap((d) => [d, d + 2]));
    expect(pat).toEqual(slots.flatMap((d) => [d + 4, d + 6]));
  });

  test('OAMDATA writes while rendering leave OAM alone and bump OAMADDR by 4', () => {
    const p = setup();
    p.oam[8] = 0x11; p.oam[12] = 0x77;
    p.cpuWrite(1, 0x18);
    runTo(p, 10, 100);
    p.cpuWrite(3, 8);
    p.cpuWrite(4, 0x55);
    p.cpuWrite(1, 0); // rendering off, so the read below is plain
    expect(p.oam[8]).toBe(0x11);
    expect(p.cpuRead(4)).toBe(0x77); // OAMADDR = 12
    p.cpuWrite(4, 0x66); // rendering off: a normal write, +1
    expect([p.oam[12], p.cpuRead(4)]).toEqual([0x66, p.oam[13]]);
  });

  test('a save state taken mid sprite fetch resumes to the same picture', () => {
    const m = new TestMapper();
    const p = setup(m);
    for (let n = 0; n < 12; n++) sprite(p, n, 95 + n, n & 1 ? 2 : 1, n & 3, n * 9);
    frame(p);
    runTo(p, 100, 262); // slot 0, between its pattern-low and pattern-high reads
    const q = new Ppu(m, REGIONS.ntsc, () => {});
    q.deserialize(p.serialize());
    p.frameReady = q.frameReady = false;
    while (!p.frameReady) { p.tick(); q.tick(); } // the rest of this frame: lines 101-239 use the restored state
    expect(q.framebuffer.subarray(101 * WIDTH)).toEqual(p.framebuffer.subarray(101 * WIDTH));
    expect(Array.from(q.serialize())).toEqual(Array.from(p.serialize()));
    expect(Array.from(q.serialize())).toEqual(Array.from(p.serialize()));
  });
});
