// Drives the built app in Edge/Chromium for a while with audio on and prints frame stats.
// Usage: npx vite preview --port 4173 (after a build), then: node scripts/shell-perf.mjs <rom.nes> [seconds] [?query]
import { chromium } from 'playwright-core';

const [rom, secs = '20', query = ''] = process.argv.slice(2);
if (!rom) { console.error('usage: node scripts/shell-perf.mjs <rom.nes> [seconds] [?audio=message]'); process.exit(2); }
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`); });
await page.goto(`http://localhost:4173/${query}`);
await page.waitForSelector('body[data-ready="1"]');
await page.setInputFiles('#rom-input', rom);
await page.waitForSelector('body[data-state="playing"]');
await page.touchscreen.tap(200, 300);
await page.waitForFunction(() => document.body.dataset.audio === 'running');
const result = await page.evaluate(async (ms) => {
  const r = window.__retro;
  const work = [], gaps = [];
  const orig = r.scheduler.tick.bind(r.scheduler);
  let lastT = 0, frames = 0;
  r.scheduler.tick = () => {
    const t = performance.now();
    if (lastT) gaps.push(t - lastT);
    lastT = t;
    const ran = orig();
    frames += ran;
    work.push(performance.now() - t);
    return ran;
  };
  const u0 = r.audio.underruns();
  await new Promise((res) => setTimeout(res, ms));
  r.scheduler.tick = orig;
  const sorted = [...work].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.floor(p * (sorted.length - 1))];
  return {
    seconds: ms / 1000, ticks: work.length, emulatedFps: frames / (ms / 1000),
    workMs: { avg: work.reduce((a, b) => a + b, 0) / work.length, p50: pct(0.5), p99: pct(0.99), worst: sorted.at(-1) },
    over20ms: work.filter((x) => x > 20).length,
    tickGapMs: { avg: gaps.reduce((a, b) => a + b, 0) / gaps.length, worst: Math.max(...gaps) },
    underrunsDuringRun: r.audio.underruns() - u0, audioMode: r.audio.mode, buffered: r.audio.buffered(),
  };
}, Number(secs) * 1000);
console.log(JSON.stringify(result, null, 1));
// Raw cost with the scheduler stopped: emulation alone, then drawing alone.
const raw = await page.evaluate(() => {
  const r = window.__retro; r.scheduler.pause();
  const buf = new Float32Array(8192), frameMs = [], drawMs = [];
  const c = document.querySelector('#screen').getContext('2d');
  const img = new ImageData(new Uint8ClampedArray(r.core.frame().pixels.buffer), 256, 240);
  for (let i = 0; i < 600; i++) { const t = performance.now(); r.core.runFrame(); r.core.drainAudio(buf); frameMs.push(performance.now() - t); }
  for (let i = 0; i < 600; i++) { const t = performance.now(); c.putImageData(img, 0, 0); drawMs.push(performance.now() - t); }
  const q = (a) => { const x = [...a].sort((m, n) => m - n); return { avg: a.reduce((m, n) => m + n, 0) / a.length, p99: x[Math.floor(0.99 * (x.length - 1))], worst: x.at(-1) }; };
  return { emulateAndDrain: q(frameMs), putImageData: q(drawMs) };
});
console.log(JSON.stringify(raw));
if (errors.length) console.log('page errors:', errors);
await page.screenshot({ path: process.env.SHOT ?? 'test-results/shell.png' });
await browser.close();
