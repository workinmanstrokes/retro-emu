// blargg's CPU suites run headless through the real bus. Each ROM reports at $6000.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ROM_DIR, runBlargg } from './harness';

const singles = (dir: string): string[] =>
  readdirSync(join(ROM_DIR, dir)).filter((f) => f.endsWith('.nes')).sort().map((f) => `${dir}/${f}`);

describe('instr_test-v5 (official and unofficial instructions)', () => {
  for (const f of singles('instr_test-v5/rom_singles')) {
    test(f, () => {
      const r = runBlargg(f);
      expect(r, r.text).toMatchObject({ status: 0 });
    }, 60_000);
  }
});

describe('instr_timing', () => {
  // The ROM is mapper 1 (MMC1) on a 32 KB PRG with CHR-RAM; it runs on the real MMC1.
  test('instr_timing', () => {
    const r = runBlargg('instr_timing/instr_timing.nes');
    expect(r, r.text).toMatchObject({ status: 0 });
  }, 120_000);
});

describe('cpu_interrupts_v2', () => {
  for (const f of singles('cpu_interrupts_v2/rom_singles')) {
    test(f, () => {
      const r = runBlargg(f);
      expect(r, r.text).toMatchObject({ status: 0 });
    }, 60_000);
  }
});
