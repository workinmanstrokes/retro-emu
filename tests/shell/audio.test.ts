import { describe, expect, test } from 'vitest';
import { AudioRing } from '../../src/shell/audio-ring';
import { ClockedSink, WorkletAudio } from '../../src/shell/audio';
import { FillEstimator } from '../../src/shell/audio-fill';
import { BufferPool, PooledSender } from '../../src/shell/audio-pool';
import { Clock } from './fakes';

const ramp = (n: number, from = 1): Float32Array => Float32Array.from({ length: n }, (_, i) => from + i);

describe('AudioRing', () => {
  test('returns what was written, in order, across the wrap point', () => {
    const ring = AudioRing.create(false, 8);
    const out = new Float32Array(6);
    expect(ring.write(ramp(6), 6)).toBe(6);
    expect(ring.read(out, 4)).toBe(4);
    expect(ring.write(ramp(5, 7), 5)).toBe(5); // wraps
    const rest = new Float32Array(7);
    expect(ring.read(rest, 7)).toBe(7);
    expect(Array.from(rest)).toEqual([5, 6, 7, 8, 9, 10, 11]);
    expect(ring.available()).toBe(0);
  });

  test('drops what does not fit instead of overwriting unplayed audio', () => {
    const ring = AudioRing.create(false, 8);
    expect(ring.write(ramp(12), 12)).toBe(8);
    expect(ring.available()).toBe(8);
  });

  test('a short read zero-fills the rest and counts one underrun per starvation, not per quantum', () => {
    const ring = AudioRing.create(false, 8);
    const out = new Float32Array(4).fill(9);
    expect(ring.read(out, 4)).toBe(0);
    expect(ring.underruns()).toBe(0); // nothing has been played yet: not an underrun
    ring.write(ramp(2), 2);
    expect(ring.read(out, 4)).toBe(2);
    expect(Array.from(out)).toEqual([1, 2, 0, 0]);
    expect(ring.underruns()).toBe(1);
    ring.read(out, 4);
    ring.read(out, 4);
    expect(ring.underruns()).toBe(1); // still the same starvation
    ring.write(ramp(8), 8);
    ring.read(out, 4); // recovered
    ring.read(out, 4);
    ring.read(out, 4); // starved again
    expect(ring.underruns()).toBe(2);
  });

  test('clear() empties the ring and forgives the gap until audio flows again', () => {
    const ring = AudioRing.create(false, 8);
    const out = new Float32Array(4);
    ring.write(ramp(4), 4);
    ring.clear();
    expect(ring.available()).toBe(0);
    ring.read(out, 4);
    expect(ring.underruns()).toBe(0);
  });

  test('counts consumed samples and survives the 32-bit counter wrapping', () => {
    const ring = AudioRing.create(false, 8);
    ring.setCountersForTest(0x7ffffffe);
    ring.write(ramp(6), 6);
    const out = new Float32Array(6);
    expect(ring.read(out, 6)).toBe(6);
    expect(Array.from(out)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ring.available()).toBe(0);
  });

  test('works over a SharedArrayBuffer so two threads can share it', () => {
    const a = AudioRing.create(true, 8);
    const b = AudioRing.over(a.header, a.data);
    a.write(ramp(3), 3);
    const out = new Float32Array(3);
    expect(b.read(out, 3)).toBe(3);
    expect(a.available()).toBe(0);
    expect(a.header.buffer).toBeInstanceOf(SharedArrayBuffer);
  });
});

describe('ClockedSink (the stand-in while the AudioContext is not running)', () => {
  test('drains at the sample rate by the wall clock, so the game keeps its pace without sound', () => {
    const clock = new Clock();
    const sink = new ClockedSink(48000, clock.now);
    sink.push(new Float32Array(4800), 4800);
    expect(sink.buffered()).toBe(4800);
    clock.t += 50;
    expect(sink.buffered()).toBeCloseTo(2400, 3);
    clock.t += 1000;
    expect(sink.buffered()).toBe(0);
    expect(sink.underruns()).toBe(0);
  });
});

describe('BufferPool (transferable chunks for the postMessage audio path)', () => {
  test('hands out `count` buffers, then none, and takes them back', () => {
    const pool = new BufferPool(3, 16);
    const a = pool.acquire(), b = pool.acquire(), c = pool.acquire();
    expect([a, b, c].every((x) => x && x.length === 16)).toBe(true);
    expect(new Set([a, b, c]).size).toBe(3);
    expect(pool.free()).toBe(0);
    expect(pool.acquire()).toBeNull(); // exhausted: the caller drops instead of allocating
    pool.release(b!);
    expect(pool.free()).toBe(1);
    expect(pool.acquire()).toBe(b);
  });

  test('a buffer that came back from the worklet is reusable; one that is detached or the wrong size is ignored', () => {
    const pool = new BufferPool(2, 8);
    const a = pool.acquire()!;
    const sent = a.buffer;
    structuredClone(sent, { transfer: [sent] }); // what postMessage does: `a` is now detached
    expect(a.length).toBe(0);
    pool.release(a);
    expect(pool.free()).toBe(1); // still the one we never took
    pool.release(new Float32Array(3));
    expect(pool.free()).toBe(1);
    pool.release(new Float32Array(8)); // the transferred-back copy arrives as a fresh view of the same size
    expect(pool.free()).toBe(2);
  });

  test('never grows beyond its size when a buffer is returned twice', () => {
    const pool = new BufferPool(1, 4);
    const a = pool.acquire()!;
    pool.release(a);
    pool.release(a);
    expect(pool.free()).toBe(1);
  });
});

describe('PooledSender', () => {
  const make = (count = 2, size = 4) => {
    const sent: { n: number; data: number[]; buf: Float32Array }[] = [];
    const sender = new PooledSender(new BufferPool(count, size), (buf, n) => sent.push({ n, data: Array.from(buf.subarray(0, n)), buf }));
    return { sent, sender };
  };
  test('copies samples into pooled buffers, splitting long pushes', () => {
    const { sent, sender } = make(4, 4);
    sender.send(Float32Array.from([1, 2, 3, 4, 5, 6]), 6);
    expect(sent.map((s) => s.data)).toEqual([[1, 2, 3, 4], [5, 6]]);
  });
  test('when the pool is empty the rest is dropped (and counted), never allocated', () => {
    const { sent, sender } = make(1, 4);
    sender.send(Float32Array.from([1, 2, 3, 4, 5, 6]), 6);
    expect(sent).toHaveLength(1);
    expect(sender.dropped).toBe(2);
    sender.send(Float32Array.from([7]), 1);
    expect(sender.dropped).toBe(3);
  });
  test('returning a buffer lets sending resume', () => {
    const { sent, sender } = make(1, 4);
    sender.send(Float32Array.from([1, 2]), 2);
    sender.send(Float32Array.from([3]), 1); // dropped
    sender.giveBack(new Float32Array(4));
    sender.send(Float32Array.from([9]), 1);
    expect(sent.map((s) => s.data)).toEqual([[1, 2], [9]]);
  });
});

describe('message-path fill estimate (sent minus consumed, exactly)', () => {
  const RATE = 48000;
  /** A WorkletAudio over a fake context and port; `report` delivers a worklet stat message. */
  function make() {
    const ctx = { currentTime: 0, state: 'running', sampleRate: RATE, addEventListener() {},
      async suspend() { ctx.state = 'suspended'; }, async resume() { ctx.state = 'running'; } };
    const port: { onmessage: ((e: { data: any }) => void) | null; posted: any[]; postMessage(m: any): void } = { onmessage: null, posted: [], postMessage(m) { this.posted.push(m); } };
    const audio = new WorkletAudio(ctx as any, { port } as any, null, () => 0);
    const report = (received: number, avail: number, at: number, underruns = 0): void => port.onmessage!({ data: { t: 'stat', received, avail, at, underruns } });
    return { ctx, audio, report, port };
  }

  test('chunks sent after the worklet took its measurement still count as queued when the report arrives', () => {
    const { ctx, audio, report } = make();
    audio.push(new Float32Array(1000), 1000);
    audio.push(new Float32Array(500), 500);
    ctx.currentTime = 0.002;
    report(1000, 1000, 0.001); // measured when only the first chunk had arrived, and nothing was consumed yet
    expect(audio.buffered()).toBeCloseTo(1500 - 0.001 * RATE, 3); // 500 still in flight + 1000 queued - 1 ms played
  });

  test('a report that arrives late does not lose what was sent in between, nor double-count what it already contains', () => {
    const { ctx, audio, report } = make();
    audio.push(new Float32Array(800), 800);
    report(800, 800, 0); // everything arrived
    audio.push(new Float32Array(800), 800); // sent after the measurement
    ctx.currentTime = 0.01;
    expect(audio.buffered()).toBeCloseTo(1600 - 0.01 * RATE, 3);
    report(1600, 1300, 0.01); // 300 consumed by the time the second chunk landed... all accounted for exactly
    expect(audio.buffered()).toBeCloseTo(1300, 3);
  });

  test('the estimate never goes below zero when the worklet starves, and underruns come from the report', () => {
    const { ctx, audio, report } = make();
    audio.push(new Float32Array(100), 100);
    report(100, 100, 0, 3);
    ctx.currentTime = 1;
    expect(audio.buffered()).toBe(0);
    expect(audio.underruns()).toBe(3);
  });

  test('suspend clears the worklet and the estimate; chunks still in flight before it are not lost track of', async () => {
    const { audio, report, port } = make();
    audio.push(new Float32Array(400), 400);
    await audio.suspend();
    expect(port.posted.at(-1)).toEqual({ t: 'clear' });
    expect(audio.buffered()).toBeGreaterThanOrEqual(0);
    report(400, 0, 0); // the in-flight chunk landed, then the clear emptied the ring
    await audio.resume();
    expect(audio.buffered()).toBe(0);
  });
});

describe('FillEstimator', () => {
  test('fill = queued at the report + sent since it was received, minus what played since', () => {
    const e = new FillEstimator();
    e.sent(1000);
    e.report(600, 500, 1);
    expect(e.fill(1.01, 1000)).toBeCloseTo(500 + 400 - 10, 6);
    expect(e.fill(5, 1000)).toBe(0);
  });
});
