// The audio path phones really use (no cross-origin isolation, so no SharedArrayBuffer): chunks are posted to
// the worklet in pooled transferable buffers. Forced with ?audio=message so it is covered wherever e2e runs.
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const NESTEST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'roms', 'cache', 'nes-test-roms', 'other', 'nestest.nes');

test('message-path audio starts on the first tap, stays fed and never runs the buffer pool dry', async ({ page }) => {
  test.skip(!existsSync(NESTEST), 'run npm run fetch-roms first');
  await page.goto('/?audio=message');
  await page.waitForSelector('body[data-ready="1"]');
  expect(await page.evaluate(() => document.body.dataset.audioMode)).toBe('message');
  await page.setInputFiles('#rom-input', NESTEST);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
  await page.touchscreen.tap(200, 300);
  await expect.poll(() => page.evaluate(() => document.body.dataset.audio)).toBe('running');
  await page.waitForTimeout(3000);
  const r = await page.evaluate(() => {
    const a = (window as any).__retro.audio;
    return { buffered: a.buffered(), dropped: a.droppedSamples(), mode: a.mode };
  });
  expect(r.mode).toBe('message');
  expect(r.dropped).toBe(0);
  expect(r.buffered).toBeGreaterThan(0); // the worklet is receiving and holding audio
  expect(r.buffered).toBeLessThan(16384);
});
