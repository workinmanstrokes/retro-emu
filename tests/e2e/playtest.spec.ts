// Playtest gate: three freely licensed homebrew games, 60 s each at phone size with touch on, played in three
// styles back to back (idle, random taps, a scripted sensible input). Asserts no page or console errors, bounded
// JS heap growth, no stall over 100 ms, and that a save state taken at 30 s loads back to identical memory.
// Needs `npm run fetch-roms`. Run it alone: it measures real time.
// Gates (ruling R9, see tests/playtest/gates.ts): the hard stall gate is the emulator's own work per animation tick
// (< 100 ms). The gap between animation frames is always measured and printed, but asserted (< 100 ms) only with
// PLAYTEST_STRICT=1: it also depends on the browser and the PC, so use strict mode on a quiet machine or in CI.
// On the message audio path the underruns after warm-up (outside the save-state check) must stay flat; a stall of 50 ms
// or more explains some, so then they are reported and only PLAYTEST_STRICT=1 asserts (tests/playtest/gates.ts).
// PLAYTEST_RECORD=1 also saves a Playwright trace per game in test-results/recordings/ (baseline for later diffs) and
// asserts no stall, because the trace's screenshot capture stalls the page (tick work 340 ms, gaps 1 s measured).
// PLAYTEST_NOOP_LOAD=1 swaps loadState for a no-op: the save-state check must then fail (proof it is not vacuous).
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type CDPSession, type Page } from '@playwright/test';
import { checkPlaytest, playtestMode } from '../playtest/gates';
import { Stats } from '../../src/shell/stats';

// `audio` is a project option: the 'playtest-message' project runs the games on the postMessage audio path
// (?audio=message), the only one phones get (GitHub Pages sends no COOP/COEP), and also asserts no underruns.
const test = base.extend<{ audio: 'default' | 'message' }>({ audio: ['default', { option: true }] });
const CACHE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'roms', 'cache', 'homebrew');
const GAMES = [
  { id: 'runner', file: 'runner.nes', label: 'nes-runner (MMC1, music)' },
  { id: 'thwaite', file: 'thwaite.nes', label: 'Thwaite (NROM, music)' },
  { id: 'rhde', file: 'rhde.nes', label: 'RHDE: Furniture Fight (NROM)' },
];
const PHASE_MS = 20_000; // idle, then random taps, then scripted: 60 s in all
const SAVE_AT_MS = 30_000; // inside the random-tap phase
const MAX_HEAP_GROWTH = 20 * 1024 * 1024;
const MODE = playtestMode(process.env);
const RECORD = MODE.record;

/** Small seeded generator so a failing run can be replayed. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Real multi-finger touch through the DevTools protocol, so a finger can be held on the D-pad while another taps A. */
class Fingers {
  private down = new Map<number, { x: number; y: number }>();
  constructor(private readonly cdp: CDPSession) {}
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd'): Promise<unknown> {
    const touchPoints = [...this.down].map(([id, p]) => ({ id, x: p.x, y: p.y }));
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  }
  async press(id: number, x: number, y: number): Promise<void> { this.down.set(id, { x, y }); await this.send('touchStart'); }
  async move(id: number, x: number, y: number): Promise<void> { this.down.set(id, { x, y }); await this.send('touchMove'); }
  async lift(id: number): Promise<void> { this.down.delete(id); await this.send('touchEnd'); }
}

const centre = async (page: Page, sel: string): Promise<{ x: number; y: number; w: number }> => {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width };
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test.describe('playtest, 412x915 with touch', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  test.setTimeout(240_000);

  for (const game of GAMES) {
    test(game.label, async ({ page, context, audio }) => {
      const MESSAGE = audio === 'message';
      const path = resolve(CACHE, game.file);
      test.skip(!existsSync(path), 'run npm run fetch-roms first');

      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });

      if (RECORD) await context.tracing.start({ screenshots: true, snapshots: false });
      // Watches for main-thread stalls: the longest gap between two animation frames.
      await page.addInitScript(() => {
        const mon = { maxGap: 0, last: 0, on: false, longTask: 0 };
        // Main-thread work over 50 ms: tells a stall in our JS from the browser or the PC starving the page.
        new PerformanceObserver((l) => { if (mon.on) for (const e of l.getEntries()) if (e.duration > mon.longTask) mon.longTask = e.duration; }).observe({ entryTypes: ['longtask'] });
        (window as any).__mon = mon;
        const loop = (t: number): void => {
          if (mon.on && mon.last > 0 && t - mon.last > mon.maxGap) mon.maxGap = t - mon.last;
          mon.last = t;
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
      await page.goto(MESSAGE ? '/?audio=message' : '/');
      await page.waitForSelector('body[data-ready="1"]');
      if (MESSAGE) expect(await page.evaluate(() => document.body.dataset.audioMode), 'the postMessage audio path is in use').toBe('message');
      await page.setInputFiles('#rom-input', path);
      await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
      await page.touchscreen.tap(206, 300); // the first tap unlocks sound, as a player's would
      await expect.poll(() => page.evaluate(() => document.body.dataset.audio)).toBe('running');

      const cdp = await context.newCDPSession(page);
      await cdp.send('HeapProfiler.enable');
      const heap = async (): Promise<number> => {
        await cdp.send('HeapProfiler.collectGarbage');
        return ((await cdp.send('Runtime.getHeapUsage')) as { usedSize: number }).usedSize;
      };
      await sleep(3000); // warm-up: lazy allocations settle
      const heap0 = await heap();
      const underrunsNow = (): Promise<number> => page.evaluate(() => (window as any).__retro.audio.underruns());
      const underrunsWarm = await underrunsNow(); // after warm-up; the save-state window below is excluded
      let underrunsBeforeCheck = 0, underrunsAfterCheck = -1;
      await page.evaluate(() => { const m = (window as any).__mon; m.maxGap = 0; m.longTask = 0; m.on = true; });

      const fingers = new Fingers(cdp);
      const dpad = await centre(page, '[data-control=dpad]');
      const pads = { a: await centre(page, '[data-control=a]'), b: await centre(page, '[data-control=b]'),
        select: await centre(page, '[data-control=select]'), start: await centre(page, '[data-control=start]') };
      const tapPad = async (id: 'a' | 'b' | 'select' | 'start', holdMs: number, finger = 5): Promise<void> => {
        await fingers.press(finger, pads[id].x, pads[id].y); await sleep(holdMs); await fingers.lift(finger);
      };

      // Samples the per-tick work time the shell's own Stats reports (worst of each 5 s window, kept as the max).
      let worstWork = 0;
      const sampler = setInterval(() => {
        page.evaluate(() => (window as any).__retro.stats().workTickWorstMs).then((v: number) => { if (v > worstWork) worstWork = v; }, () => {});
      }, 1000);

      const t0 = Date.now();
      const saved: { state: number[]; cpu: number[]; oam: number[]; prg: number[] } = { state: [], cpu: [], oam: [], prg: [] };
      let loadedBack: { state: number[]; cpu: number[]; oam: number[]; prg: number[] } | null = null;
      let saveDone = false;

      // The save-state check: pause, snapshot, play on, pause, load, compare. Called once, at 30 s.
      // The check's own page.evaluate calls copy large arrays on the page's main thread, so the stall monitor is off for it.
      const saveCheck = async (): Promise<void> => {
        underrunsBeforeCheck = await underrunsNow(); // the pause below starves the audio on purpose
        await page.evaluate(() => { (window as any).__mon.on = false; });
        const snap = (): { state: number[]; cpu: number[]; oam: number[]; prg: number[] } => {
          const r = (window as any).__retro;
          const d = r.core.debug;
          return { state: [...r.core.saveState()], cpu: [...d.readMemory('cpu', 0, 0x800)], oam: [...d.readMemory('oam', 0, 256)], prg: [...d.readMemory('prg-ram', 0, 0x2000)] };
        };
        await page.evaluate(() => (window as any).__retro.scheduler.pause());
        Object.assign(saved, await page.evaluate(snap));
        await page.evaluate(() => (window as any).__retro.scheduler.start());
        // Play on with input for 1.5 s so the game moves on even from a static screen (a no-op load could not pass).
        const driveEnd = Date.now() + 1500;
        for (let i = 0; Date.now() < driveEnd; i++) {
          const ang = (i % 4) * (Math.PI / 2);
          await fingers.press(7, dpad.x + Math.cos(ang) * 45, dpad.y + Math.sin(ang) * 45);
          await tapPad((['a', 'start', 'b'] as const)[i % 3], 90, 8);
          await sleep(120);
          await fingers.lift(7);
        }
        await page.evaluate(() => (window as any).__retro.scheduler.pause());
        const moved = await page.evaluate(snap);
        // The check is only meaningful if play really moved the machine on between the save and the load.
        expect(moved.state, 'the game moved on after the save (full state differs)').not.toEqual(saved.state);
        expect(moved.cpu, 'the game moved on after the save (CPU RAM differs)').not.toEqual(saved.cpu);
        if (process.env.PLAYTEST_NOOP_LOAD === '1') await page.evaluate(() => { (window as any).__retro.core.loadState = () => ({ ok: true }); });
        const ok = await page.evaluate((s: number[]) => (window as any).__retro.core.loadState(new Uint8Array(s)).ok, saved.state);
        expect(ok, 'the 30 s save state loads').toBe(true);
        loadedBack = await page.evaluate(snap);
        await page.evaluate(() => (window as any).__retro.scheduler.start());
        await page.evaluate(() => { const m = (window as any).__mon; m.last = 0; m.on = true; });
        await sleep(1500); // let the audio settle after the restart before counting again
        underrunsAfterCheck = await underrunsNow();
        saveDone = true;
      };

      // ---- phase 1: idle ----
      await sleep(PHASE_MS);

      // ---- phase 2: random taps (buttons and the D-pad), seeded ----
      const rand = rng(0x5eed + GAMES.indexOf(game));
      const randomEnd = t0 + 2 * PHASE_MS;
      while (Date.now() < randomEnd) {
        if (!saveDone && Date.now() - t0 >= SAVE_AT_MS) await saveCheck();
        const pick = Math.floor(rand() * 5);
        if (pick === 4) {
          const ang = rand() * 2 * Math.PI;
          await fingers.press(6, dpad.x + Math.cos(ang) * 40, dpad.y + Math.sin(ang) * 40);
          await sleep(60 + rand() * 300);
          await fingers.lift(6);
        } else {
          await tapPad((['a', 'b', 'select', 'start'] as const)[pick], 40 + rand() * 200);
        }
        await sleep(30 + rand() * 250);
      }

      // ---- phase 3: scripted, sensible: start the game, then run right and jump ----
      await tapPad('start', 150);
      await sleep(800);
      await tapPad('a', 150); // dismiss a title or intro screen
      const scriptEnd = t0 + 3 * PHASE_MS;
      while (Date.now() < scriptEnd) {
        await fingers.press(6, dpad.x + dpad.w * 0.35, dpad.y); // hold right
        for (let i = 0; i < 4 && Date.now() < scriptEnd; i++) { await tapPad('a', 220); await sleep(380); } // jump along
        await fingers.lift(6);
        await fingers.press(6, dpad.x - dpad.w * 0.35, dpad.y); // and back left
        await sleep(300);
        await fingers.lift(6);
      }
      clearInterval(sampler);

      const end = await page.evaluate(() => {
        const r = (window as any).__retro;
        (window as any).__mon.on = false;
        return { maxGap: (window as any).__mon.maxGap as number, longTask: (window as any).__mon.longTask as number, stats: r.stats(), underruns: r.audio.underruns(),
          halted: r.core.halted(), state: document.body.dataset.state, mode: document.body.dataset.audioMode };
      });
      const heap1 = await heap(); // after the readings above: collecting garbage pauses the page for a while
      if (RECORD) await context.tracing.stop({ path: resolve('test-results', 'recordings', `${game.id}.zip`) });

      const growth = heap1 - heap0;
      console.log(`[playtest] ${game.id}: heap ${(heap0 / 1048576).toFixed(1)} -> ${(heap1 / 1048576).toFixed(1)} MB (growth ${(growth / 1048576).toFixed(2)} MB), `
        + `worst rAF gap ${end.maxGap.toFixed(1)} ms, longest JS long task ${end.longTask.toFixed(1)} ms, worst tick work ${worstWork.toFixed(1)} ms, last-5s ${JSON.stringify(end.stats)}, `
        + `underruns total ${end.underruns} (warm ${underrunsWarm}, before check ${underrunsBeforeCheck}, after check ${underrunsAfterCheck}), audio ${end.mode}, state ${end.state}`);
      console.log(`[playtest] ${game.id}: shell stats readout:\n${Stats.format(end.stats)}`);

      expect(problems, 'no page errors or console errors').toEqual([]);
      expect(end.halted, 'the CPU never hit an undefined opcode').toBeNull();
      expect(end.state).toBe('playing');
      expect(growth, 'JS heap growth').toBeLessThan(MAX_HEAP_GROWTH);
      const underrunsAfterWarmup = MESSAGE ? (underrunsBeforeCheck - underrunsWarm) + (end.underruns - underrunsAfterCheck) : undefined;
      const gate = checkPlaytest({ tickWorkMs: worstWork, frameGapMs: end.maxGap, underruns: underrunsAfterWarmup }, MODE);
      for (const n of gate.notes) console.log(`[playtest] ${game.id}: note: ${n}`);
      expect(gate.failures, 'stall gate').toEqual([]);
      expect(saveDone, 'the 30 s save check ran').toBe(true);
      expect(loadedBack!.cpu, 'CPU RAM after loading the 30 s state').toEqual(saved.cpu);
      expect(loadedBack!.oam, 'OAM after loading').toEqual(saved.oam);
      expect(loadedBack!.prg, 'cartridge RAM after loading').toEqual(saved.prg);
      expect(loadedBack!.state, 'a fresh save of the loaded state is byte-identical').toEqual(saved.state);
    });
  }
});

// Found by the game-build-critique pass: a tap shorter than one frame was released before any frame read it,
// so the game never saw Start. The hub now holds a press until a frame has run.
test.describe('quick taps, 412x915 with touch', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  test('a zero-length tap on Start still starts the game', async ({ page, audio }) => {
    test.skip(audio === 'message', 'covered once, on the default project');
    const path = resolve(CACHE, 'thwaite.nes');
    test.skip(!existsSync(path), 'run npm run fetch-roms first');
    await page.goto('/');
    await page.waitForSelector('body[data-ready="1"]');
    await page.setInputFiles('#rom-input', path);
    await expect(page.locator('body')).toHaveAttribute('data-state', 'playing');
    await page.waitForTimeout(2500);
    const sig = (): Promise<number> => page.evaluate(() => {
      const f = (window as any).__retro.core.frame().pixels as Uint32Array;
      let h = 0;
      for (let i = 0; i < f.length; i += 97) h = (h * 31 + f[i]) | 0;
      return h;
    });
    const before = await sig();
    const c = await centre(page, '[data-control=start]');
    for (let i = 0; i < 6; i++) { await page.touchscreen.tap(c.x, c.y); await sleep(700); }
    expect(await sig(), 'the title screen changed').not.toBe(before);
  });
});
