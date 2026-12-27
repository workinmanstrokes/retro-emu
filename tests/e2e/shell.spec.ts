import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const NESTEST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'roms', 'cache', 'nes-test-roms', 'other', 'nestest.nes');
const VIEWPORTS = [
  { name: '360x780', width: 360, height: 780 },
  { name: '390x844', width: 390, height: 844 },
  { name: '412x915', width: 412, height: 915 },
  { name: '915x412 landscape', width: 915, height: 412 },
];

const noOverflow = (page: Page) => page.evaluate(() => ({
  w: document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth,
  h: document.documentElement.scrollHeight <= innerHeight && document.body.scrollHeight <= innerHeight,
}));
const canvasColours = (page: Page) => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>('#screen')!;
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  const seen = new Set<number>();
  for (let i = 0; i < d.length; i += 4) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  return seen.size;
});
/** iNES, NROM, one 16 KB PRG whose first byte is a JAM opcode ($02). */
const crashRom = (): Buffer => {
  const b = Buffer.alloc(16 + 16384 + 8192);
  b.set([0x4e, 0x45, 0x53, 0x1a, 1, 1], 0);
  b[16] = 0x02;
  b[16 + 16384 - 4] = 0x00; b[16 + 16384 - 3] = 0x80; // reset vector $8000
  return b;
};

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true });

    test.beforeEach(async ({ page }) => {
      await page.goto('/');
      await page.waitForSelector('body[data-ready="1"]');
    });

    test('no overflow: scrollWidth <= innerWidth and scrollHeight <= innerHeight', async ({ page }) => {
      expect(await noOverflow(page)).toEqual({ w: true, h: true });
      await page.locator('#menu-button').tap();
      await expect(page.locator('#menu')).toBeVisible();
      expect(await noOverflow(page)).toEqual({ w: true, h: true });
    });

    test('touch controls are at least 48 px and fully on screen', async ({ page }) => {
      for (const sel of ['#menu-button', '[data-control=dpad]', '[data-control=a]', '[data-control=b]', '[data-control=select]', '[data-control=start]']) {
        const box = await page.locator(sel).boundingBox();
        expect(box, sel).not.toBeNull();
        expect(box!.width, `${sel} width`).toBeGreaterThanOrEqual(48);
        expect(box!.height, `${sel} height`).toBeGreaterThanOrEqual(48);
        expect(box!.x, sel).toBeGreaterThanOrEqual(0);
        expect(box!.y, sel).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, sel).toBeLessThanOrEqual(vp.width);
        expect(box!.y + box!.height, sel).toBeLessThanOrEqual(vp.height);
      }
    });

    test('first tap resumes the AudioContext', async ({ page }) => {
      expect(await page.evaluate(() => document.body.dataset.audio)).not.toBe('running');
      await page.touchscreen.tap(vp.width / 2, vp.height / 2);
      await expect.poll(() => page.evaluate(() => document.body.dataset.audio)).toBe('running');
    });

    test('picking a non-ROM file shows the error and the app still responds', async ({ page }) => {
      await page.setInputFiles('#rom-input', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('this is not a rom, just some text') });
      await expect(page.locator('#toast')).toContainText("isn't an NES ROM");
      await page.locator('#menu-button').tap();
      await expect(page.locator('#menu')).toBeVisible();
      expect(await noOverflow(page)).toEqual({ w: true, h: true });
    });

    test('an unsupported mapper is named', async ({ page }) => {
      const b = crashRom();
      b[6] = 0x90; // mapper 9
      await page.setInputFiles('#rom-input', { name: 'm9.nes', mimeType: 'application/octet-stream', buffer: b });
      await expect(page.locator('#toast')).toContainText("Mapper 9 isn't supported yet");
    });

    test('a ROM that crashes the CPU shows a message instead of freezing the page', async ({ page }) => {
      await page.setInputFiles('#rom-input', { name: 'crash.nes', mimeType: 'application/octet-stream', buffer: crashRom() });
      await expect(page.locator('#fatal')).toBeVisible();
      await expect(page.locator('#fatal-message')).toContainText('undefined opcode $02');
      expect(await noOverflow(page)).toEqual({ w: true, h: true });
      await page.locator('#menu-button').tap(); // the page still responds
      await expect(page.locator('#menu')).toBeVisible();
    });

    test('nestest.nes loads via the picker and draws a non-blank frame', async ({ page }) => {
      test.skip(!existsSync(NESTEST), 'run npm run fetch-roms first');
      await page.setInputFiles('#rom-input', NESTEST);
      await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
      await expect.poll(() => canvasColours(page), { timeout: 5000 }).toBeGreaterThan(1);
      expect(await noOverflow(page)).toEqual({ w: true, h: true });
    });

    test('touching A and the D-pad changes the pad state; letting go clears it', async ({ page, context }) => {
      const cdp = await context.newCDPSession(page);
      const touch = async (type: 'touchStart' | 'touchEnd', sel: string) => {
        const b = (await page.locator(sel).boundingBox())!;
        await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: b.x + b.width / 2 + (sel.includes('dpad') ? b.width * 0.3 : 0), y: b.y + b.height / 2, id: 1 }] });
      };
      await touch('touchStart', '[data-control=a]');
      await expect(page.locator('body')).toHaveAttribute('data-pad', '1'); // A
      await touch('touchEnd', '[data-control=a]');
      await expect(page.locator('body')).toHaveAttribute('data-pad', '0');
      await touch('touchStart', '[data-control=dpad]');
      await expect(page.locator('body')).toHaveAttribute('data-pad', String(0x80)); // Right
      await touch('touchEnd', '[data-control=dpad]');
      await expect(page.locator('body')).toHaveAttribute('data-pad', '0');
    });
  });
}
