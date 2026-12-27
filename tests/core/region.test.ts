import { expect, test } from 'vitest';
import { REGIONS } from '../../src/core/region';
import { crc32 } from '../../src/core/crc32';

test('NES NTSC timing derives 3 PPU dots per CPU cycle and ~60.1 fps', () => {
  const t = REGIONS.ntsc;
  expect(t.cpuDivider / t.ppuDivider).toBe(3);
  expect(t.masterHz / t.ppuDivider / (t.scanlines * t.dotsPerLine - 0.5)).toBeCloseTo(t.fps, 2);
});
test('crc32 of "123456789" is 0xCBF43926', () =>
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926));
