import { describe, expect, test } from 'vitest';
import { Stats } from '../../src/shell/stats';

const F = 1000 / 60;
/** Feeds `n` ticks of a steady 60 Hz display starting at `from` ms; `at` may override one tick's gap / work / frames / underruns. */
function feed(s: Stats, n: number, from = 0, over: { i?: number; gap?: number; work?: number; ran?: number; under?: number } = {}, under = 0): number {
  let t = from;
  for (let i = 0; i < n; i++) {
    t += i === over.i && over.gap !== undefined ? over.gap : F;
    s.record(t, i === over.i && over.work !== undefined ? over.work : 5, i === over.i && over.ran !== undefined ? over.ran : 1, i === over.i && over.under !== undefined ? over.under : under);
  }
  return t;
}

describe('frame time is the gap between animation frames', () => {
  test('a stall outside tick() work shows up in the worst gap although the work was tiny', () => {
    const s = new Stats();
    s.begin(0, 0);
    const end = feed(s, 300, 0, { i: 100, gap: 48, work: 1 });
    const snap = s.snapshot(end);
    expect(snap.sessionWorstGapMs).toBeCloseTo(48, 3);
    expect(snap.windowWorstGapMs).toBeCloseTo(48, 3);
    expect(snap.workTickWorstMs).toBe(5);
  });

  test('a legitimate 2-frame tick is not a slow frame: work is divided by the frames it ran', () => {
    const s = new Stats();
    s.begin(0, 0);
    const end = feed(s, 120, 0, { i: 60, work: 12, ran: 2 });
    const snap = s.snapshot(end);
    expect(snap.sessionWorstGapMs).toBeCloseTo(F, 3);
    expect(snap.workTickWorstMs).toBe(12); // the per-tick figure is still there for the R9 gate
    expect(snap.workPerFrameMs).toBeCloseTo((119 * 5 + 12) / 121, 3);
  });

  test('average fps counts emulated frames over the whole session; the window forgets old spikes, the session does not', () => {
    const s = new Stats();
    s.begin(0, 0);
    const end = feed(s, 1200, 0, { i: 10, gap: 60 }); // 20 s, a spike at the start
    const snap = s.snapshot(end);
    expect(snap.sessionFps).toBeGreaterThan(59);
    expect(snap.sessionFps).toBeLessThan(60.5);
    expect(snap.sessionWorstGapMs).toBeCloseTo(60, 3);
    expect(snap.windowWorstGapMs).toBeCloseTo(F, 3);
    expect(snap.windowFps).toBeGreaterThan(59);
    expect(snap.sessionSeconds).toBeGreaterThan(19.9);
  });

  test('ticks that ran no frame lower the fps but not the gap', () => {
    const s = new Stats();
    s.begin(0, 0);
    let t = 0;
    for (let i = 0; i < 300; i++) { t += F; s.record(t, 0.1, i % 2, 0); } // every other tick runs a frame
    const snap = s.snapshot(t);
    expect(snap.sessionFps).toBeGreaterThan(29);
    expect(snap.sessionFps).toBeLessThan(31);
    expect(snap.sessionWorstGapMs).toBeCloseTo(F, 3);
  });

  test('begin() starts a new session; breakGap() keeps a pause from counting as a stall', () => {
    const s = new Stats();
    s.begin(0, 0);
    let t = feed(s, 60);
    s.breakGap(); // paused, hidden for 30 s
    t += 30_000;
    t = feed(s, 60, t);
    expect(s.snapshot(t).sessionWorstGapMs).toBeCloseTo(F, 3);
    s.begin(t, 0);
    expect(s.snapshot(t)).toMatchObject({ sessionSeconds: 0, sessionFps: 0, sessionWorstGapMs: 0, underrunsTotal: 0 });
  });
});

describe('underruns', () => {
  test('a running total since the game started (not since the page loaded), next to the recent rate', () => {
    const s = new Stats();
    s.begin(0, 7); // 7 happened before this game
    let t = feed(s, 600, 0, {}, 7); // 10 s, none
    t = feed(s, 300, t, {}, 9); // 5 s with 2 more
    const snap = s.snapshot(t);
    expect(snap.underrunsTotal).toBe(2);
    expect(snap.underrunsPerMin).toBeGreaterThan(20);
    t = feed(s, 600, t, {}, 9); // 10 quiet seconds: the total stays, the rate falls to 0
    expect(s.snapshot(t).underrunsTotal).toBe(2);
    expect(s.snapshot(t).underrunsPerMin).toBe(0);
  });
});

test('an empty window gives zeros, not NaN', () => {
  expect(new Stats().snapshot(1000)).toEqual({ sessionSeconds: 0, sessionFps: 0, sessionWorstGapMs: 0, windowFps: 0, windowWorstGapMs: 0, workPerFrameMs: 0, workTickWorstMs: 0, underrunsTotal: 0, underrunsPerMin: 0 });
});

test('format is plain text a screenshot at 2:00 answers the pass bar with', () => {
  const text = Stats.format({ sessionSeconds: 120.4, sessionFps: 59.9, sessionWorstGapMs: 17.8, windowFps: 60, windowWorstGapMs: 16.9, workPerFrameMs: 3.04, workTickWorstMs: 7.1, underrunsTotal: 0, underrunsPerMin: 0 });
  expect(text.split('\n')).toEqual([
    'Run 2:00',
    'Speed 59.9 fps avg',
    'Slowest frame 17.8 ms',
    'Last 5 s 60 fps, slowest 16.9 ms',
    'Work 3.0 ms per frame (tick max 7.1)',
    'Sound dropouts 0 total, 0/min now',
  ]);
});
