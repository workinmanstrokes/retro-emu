// Installable and offline: manifest values, service worker control, an offline reload that still boots the shell,
// no console errors, and a screenshot per phone viewport (look at them in test-results/screens/).
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const VIEWPORTS = [{ w: 360, h: 780 }, { w: 390, h: 844 }, { w: 412, h: 915 }, { w: 915, h: 412 }];

test('manifest is installable fullscreen on any orientation, with real icons', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const res = await request.get(new URL(href!, page.url()).href);
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m).toMatchObject({ display: 'fullscreen', orientation: 'any', start_url: './', scope: './', name: 'Retro Emu' });
  for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    const icon = m.icons.find((i: any) => i.sizes === size && i.purpose === purpose);
    expect(icon, `${size} ${purpose}`).toBeTruthy();
    const png = await request.get(new URL(icon.src, new URL(href!, page.url())).href);
    expect(png.ok()).toBe(true);
    expect(png.headers()['content-type']).toContain('image/png');
  }
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
});

test('the service worker takes control and the shell boots offline on a reload', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the worker
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await expect(page.locator('#menu-button')).toBeVisible();
  // A navigation with a query (the ?audio=message test hook) also resolves offline.
  await page.goto('/?audio=message');
  await page.waitForSelector('body[data-ready="1"]');
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

for (const { w, h } of VIEWPORTS) {
  test(`screenshot and no overflow at ${w}x${h}`, async ({ page }) => {
    mkdirSync('test-results/screens', { recursive: true });
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    await page.waitForSelector('body[data-ready="1"]');
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight }));
    expect(o.sw).toBeLessThanOrEqual(o.iw);
    expect(o.sh).toBeLessThanOrEqual(o.ih);
    await page.screenshot({ path: `test-results/screens/${w}x${h}.png` });
  });
}
