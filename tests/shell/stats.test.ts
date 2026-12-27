import { expect, test } from 'vitest';
import { Stats } from '../../src/shell/stats';

test('fps, average and worst frame time over the last 5 s', () => {
  const s = new Stats();
  for (let i = 0; i < 600; i++) s.record(i * (1000 / 60), i === 500 ? 18 : 5, 1, 0); // 10 s at 60 fps, one 18 ms spike
  const snap = s.snapshot(599 * (1000 / 60));
  expect(snap.fps).toBeGreaterThan(59);
  expect(snap.fps).toBeLessThan(61);
  expect(snap.avgMs).toBeCloseTo(5, 0);
  expect(snap.worstMs).toBe(18);
});

test('old samples fall out of the window', () => {
  const s = new Stats();
  s.record(0, 30, 1, 0); // a spike 10 s ago
  for (let i = 1; i <= 300; i++) s.record(10_000 + i * 16, 4, 1, 0);
  expect(s.snapshot(10_000 + 300 * 16).worstMs).toBe(4);
});

test('ticks that ran no frame are not counted as frames', () => {
  const s = new Stats();
  for (let i = 0; i < 300; i++) s.record(i * 16.667, 0.1, i % 2, 0); // a 120 Hz display: every other tick runs one
  expect(s.snapshot(299 * 16.667).fps).toBeGreaterThan(29);
  expect(s.snapshot(299 * 16.667).fps).toBeLessThan(31);
});

test('underruns per minute from the change in the running total', () => {
  const s = new Stats();
  for (let i = 0; i <= 300; i++) s.record(i * 16, 4, 1, i < 150 ? 0 : 2); // two underruns inside the 4.8 s span
  expect(s.snapshot(300 * 16).underrunsPerMin).toBeGreaterThan(24);
  expect(s.snapshot(300 * 16).underrunsPerMin).toBeLessThan(26);
});

test('an empty window gives zeros, not NaN', () => {
  expect(new Stats().snapshot(1000)).toEqual({ fps: 0, avgMs: 0, worstMs: 0, underrunsPerMin: 0 });
});

test('format gives a one-line readout', () => {
  expect(Stats.format({ fps: 60, avgMs: 6.64, worstMs: 11.2, underrunsPerMin: 0 })).toBe('60 fps  avg 6.6 ms  worst 11.2 ms  underruns 0/min');
});
