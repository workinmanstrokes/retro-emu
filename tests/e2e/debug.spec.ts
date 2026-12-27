// The debug panel in a real browser: opens from the menu, fits a phone, stops on a breakpoint, docks on a wide screen,
// and leaves nothing running when closed. Needs nestest.nes in tests/roms/cache (npm run fetch-roms).
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const NESTEST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'roms', 'cache', 'nes-test-roms', 'other', 'nestest.nes');
const TABS = ['CPU', 'Code', 'Memory', 'Video', 'Sound'];

/** Records every interval the page creates and clears, so a test can tell whether a refresh timer is alive. */
const trackTimers = (page: Page) => page.addInitScript(() => {
  const live = new Map<number, number>();
  (window as any).__timers = live;
  const set = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
  window.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => { const id = set(fn, ms, ...args); live.set(id, ms ?? 0); return id; }) as typeof setInterval;
  window.clearInterval = ((id?: number) => { if (id !== undefined) live.delete(id); clear(id); }) as typeof clearInterval;
});
const refreshTimers = (page: Page) => page.evaluate(() => [...(window as any).__timers.values()].filter((ms: number) => ms === 100).length);
const panelState = (page: Page) => page.evaluate(() => {
  const r = (window as any).__retro;
  return { open: r.debug.isOpen(), refreshing: r.debug.isRefreshing(), tracing: r.core.debug.tracing(), active: r.core.debug.active(), running: r.scheduler.running };
});

async function boot(page: Page): Promise<void> {
  await trackTimers(page);
  await page.goto('/');
  await page.waitForSelector('body[data-ready="1"]');
  await page.setInputFiles('#rom-input', NESTEST);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
}
const openPanel = async (page: Page, touch: boolean): Promise<void> => {
  const press = async (loc: ReturnType<Page['locator']>): Promise<void> => { if (touch) await loc.tap(); else await loc.click(); };
  await press(page.locator('#menu-button'));
  await press(page.getByRole('menuitem', { name: 'Debug' }));
  await expect(page.locator('#debug')).toBeVisible();
};
const noPageOverflow = (page: Page) => page.evaluate(() => ({
  w: document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth,
  h: document.documentElement.scrollHeight <= innerHeight && document.body.scrollHeight <= innerHeight,
}));

test.beforeEach(() => { test.skip(!existsSync(NESTEST), 'run npm run fetch-roms first'); });

test.describe('phone, 412x915', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test('the Debug menu entry is enabled and opens a full-screen sheet that does not overflow, on every tab', async ({ page }) => {
    await boot(page);
    await page.locator('#menu-button').tap();
    await expect(page.getByRole('menuitem', { name: 'Debug' })).toBeEnabled();
    await page.getByRole('menuitem', { name: 'Debug' }).tap();
    const sheet = page.locator('#debug');
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box).toMatchObject({ x: 0, y: 0, width: 412, height: 915 });
    expect(await noPageOverflow(page)).toEqual({ w: true, h: true });
    for (const name of TABS) {
      await page.getByRole('tab', { name }).tap();
      await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      const o = await page.evaluate(() => {
        const s = document.querySelector('#debug')!, b = s.querySelector<HTMLElement>('.body')!;
        return { sheetW: s.scrollWidth <= s.clientWidth, bodyW: b.scrollWidth <= b.clientWidth, onScreen: b.getBoundingClientRect().right <= innerWidth };
      });
      expect(o, `${name} tab`).toEqual({ sheetW: true, bodyW: true, onScreen: true });
      expect(await noPageOverflow(page), `${name} tab page`).toEqual({ w: true, h: true });
    }
  });

  test('every tab shows real data from the running game', async ({ page }) => {
    await boot(page);
    await openPanel(page, true);
    await expect(page.locator('#debug .regs b').first()).toHaveText(/^\$[0-9A-F]{2}$/);
    await page.getByRole('tab', { name: 'Code' }).tap();
    await expect(page.locator('#debug .line').first()).toContainText(/[0-9A-F]{4}/);
    expect(await page.locator('#debug .line').count()).toBeGreaterThan(10);
    await page.getByRole('tab', { name: 'Memory' }).tap();
    expect(await page.locator('#debug .byte').count()).toBe(256);
    await page.getByRole('tab', { name: 'Video' }).tap();
    await page.getByRole('button', { name: 'patterns' }).tap();
    const colours = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('#debug .picture')!;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < d.length; i += 4) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      return { w: c.width, h: c.height, n: seen.size };
    });
    expect([colours.w, colours.h]).toEqual([256, 128]);
    expect(colours.n).toBeGreaterThan(1);
    await page.getByRole('tab', { name: 'Sound' }).tap();
    await expect(page.locator('#debug .card')).toHaveCount(5);
  });

  test('a scanline breakpoint stops the game and says where; closing clears it and resumes the game', async ({ page }) => {
    await boot(page);
    await openPanel(page, true);
    await page.locator('#debug .kind').selectOption('scanline');
    await page.locator('#debug .bp-form input').fill('120');
    await page.getByRole('button', { name: 'Add' }).tap();
    await expect(page.locator('#debug .bps li')).toContainText('line 120');
    expect((await panelState(page)).active).toBe(true);
    await expect.poll(async () => (await panelState(page)).running).toBe(false); // the game stopped by itself
    expect(await page.evaluate(() => (window as any).__retro.core.ppu.line)).toBe(120);
    await expect(page.locator('#toast')).toContainText('Breakpoint: line 120');
    await page.getByRole('tab', { name: 'CPU' }).tap();
    await expect(page.locator('#debug .note')).toContainText('Stopped at line 120');
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();

    // a tap on a code line toggles an exec breakpoint on it
    await page.getByRole('tab', { name: 'Code' }).tap();
    await page.locator('#debug .line').nth(2).tap();
    await expect(page.locator('#debug .line').nth(2).locator('.mark')).toHaveText('●');
    await page.locator('#debug .line').nth(2).tap();
    await expect(page.locator('#debug .line').nth(2).locator('.mark')).not.toHaveText('●');

    await page.getByRole('button', { name: 'Close' }).tap();
    await expect(page.locator('#debug')).toBeHidden();
    await expect.poll(async () => (await panelState(page)).running).toBe(true); // closing puts the game back to work
    expect(await panelState(page)).toMatchObject({ open: false, refreshing: false, tracing: false, active: false });
  });

  test('Step moves the program counter by one instruction and Frame redraws the picture', async ({ page }) => {
    await boot(page);
    await openPanel(page, true);
    await page.getByRole('button', { name: 'Pause' }).tap();
    expect((await panelState(page)).running).toBe(false);
    const pc = (): Promise<number> => page.evaluate(() => (window as any).__retro.core.cpu.pc);
    const before = await pc();
    const cyclesBefore = await page.evaluate(() => (window as any).__retro.core.cpu.cycles);
    await page.getByRole('button', { name: 'Step' }).tap();
    const cyclesAfter = await page.evaluate(() => (window as any).__retro.core.cpu.cycles);
    expect(cyclesAfter - cyclesBefore).toBeGreaterThan(0);
    expect(cyclesAfter - cyclesBefore).toBeLessThan(10); // one instruction (or an interrupt entry), not a frame
    expect(await pc()).not.toBe(before);
    await page.getByRole('tab', { name: 'CPU' }).tap();
    const shown = await page.locator('#debug .cpu .regs div', { hasText: 'PC' }).locator('b').textContent();
    expect(shown).toBe('$' + (await pc()).toString(16).toUpperCase().padStart(4, '0'));
    await page.getByRole('button', { name: 'Frame' }).tap();
    expect(await page.evaluate(() => (window as any).__retro.core.ppu.line)).toBeLessThan(20); // stopped just past the frame's end
  });

  test('typing in a panel field is not read as game buttons', async ({ page }) => {
    await boot(page);
    await openPanel(page, true);
    await page.getByRole('tab', { name: 'Memory' }).tap();
    const addr = page.getByLabel('Page start address');
    await addr.focus();
    await addr.fill('');
    await page.keyboard.type('zx1A');
    await expect(addr).toHaveValue('zx1A');
    expect(await page.evaluate(() => document.body.dataset.pad ?? '0')).toBe('0');
  });
});

test.describe('wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the panel docks to the right and the game keeps the rest', async ({ page }) => {
    await boot(page);
    await openPanel(page, false);
    const panel = (await page.locator('#debug').boundingBox())!;
    expect(panel).toMatchObject({ x: 1280 - 440, width: 440, height: 800 });
    const shell = (await page.locator('#app').boundingBox())!;
    expect(shell.x + shell.width).toBeLessThanOrEqual(1280 - 440);
    const screen = (await page.locator('#screen').boundingBox())!;
    expect(screen.x + screen.width).toBeLessThanOrEqual(1280 - 440);
    expect(screen.width).toBeGreaterThan(256); // still a usable picture
    expect(await noPageOverflow(page)).toEqual({ w: true, h: true });
  });
});

test.describe('closing', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('leaves no refresh timer, no trace and no breakpoints, and the game keeps running at full speed', async ({ page }) => {
    await boot(page);
    const idle = await refreshTimers(page);
    expect(await panelState(page)).toMatchObject({ open: false, refreshing: false });
    await openPanel(page, false);
    expect(await refreshTimers(page)).toBe(idle + 1); // exactly one 10 Hz timer while open
    expect((await panelState(page)).refreshing).toBe(true);
    await page.getByRole('tab', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'Trace' }).click();
    expect((await panelState(page)).tracing).toBe(true);
    await page.getByRole('tab', { name: 'CPU' }).click();
    await page.locator('#debug .bp-form input').fill('F000');
    await page.getByRole('button', { name: 'Add' }).click();
    expect((await panelState(page)).active).toBe(true);

    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('#debug')).toBeHidden();
    expect(await refreshTimers(page)).toBe(idle);
    expect(await panelState(page)).toMatchObject({ open: false, refreshing: false, tracing: false, active: false, running: true });

    // the timer is really gone: the view isn't redrawn any more, and the game still makes progress
    await page.evaluate(() => { (window as any).__redraws = 0; new MutationObserver(() => (window as any).__redraws++).observe(document.querySelector('#debug')!, { subtree: true, childList: true, characterData: true }); });
    const frames = (): Promise<number> => page.evaluate(() => (window as any).__retro.core.cpu.cycles);
    const f0 = await frames();
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => (window as any).__redraws)).toBe(0);
    expect(await frames()).not.toBe(f0);
    // reopening starts one timer again
    await openPanel(page, false);
    expect(await refreshTimers(page)).toBe(idle + 1);
  });
});
