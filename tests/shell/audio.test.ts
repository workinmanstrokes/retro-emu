import { describe, expect, test } from 'vitest';
import { AudioRing } from '../../src/shell/audio-ring';
import { ClockedSink } from '../../src/shell/audio';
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
