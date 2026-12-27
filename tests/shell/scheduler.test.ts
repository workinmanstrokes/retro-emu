import { beforeEach, describe, expect, test } from 'vitest';
import type { Debug } from '../../src/core/core';
import { REGIONS } from '../../src/core/region';
import { MASTER_GAIN, Scheduler } from '../../src/shell/scheduler';
import { Clock, FakeAudio, FakeCore } from './fakes';

const FRAME_MS = 1000 / 60;
const frameSamples = (a: FakeAudio): number => a.sampleRate / REGIONS.ntsc.fps;

let clock: Clock, audio: FakeAudio, core: FakeCore, errors: string[], sched: Scheduler;
const step = (ms = FRAME_MS): number => { clock.t += ms; audio.elapse(ms); return sched.tick(); };

beforeEach(() => {
  clock = new Clock();
  audio = new FakeAudio();
  core = new FakeCore(Math.round(frameSamples(audio)));
  errors = [];
  sched = new Scheduler(core, audio, clock.now, { onError: (m) => errors.push(m) });
  sched.start();
});

describe('pacing', () => {
  test('keeps the audio buffer between 2 and 4 frames under a steady 60 Hz tick', () => {
    for (let i = 0; i < 600; i++) {
      step();
      const frames = audio.buffered() / frameSamples(audio);
      expect(frames, `tick ${i}`).toBeGreaterThanOrEqual(2 - 1e-6);
      expect(frames, `tick ${i}`).toBeLessThanOrEqual(4.01); // the very first tick fills an empty queue with 3 frames
    }
    expect(core.frames).toBeGreaterThan(595); // about one emulated frame per tick, not more
    expect(core.frames).toBeLessThan(606);
  });

  test('never runs more than 3 frames in one animation tick, and a steady 60 Hz never needs a 3rd (the first tick, into an empty queue, may)', () => {
    let most = 0;
    for (let i = 0; i < 100; i++) most = Math.max(most, step(i % 7 === 0 ? 200 : FRAME_MS));
    expect(most).toBe(3);
    for (let i = 0; i < 5; i++) step(); // settle
    let steady = 0;
    for (let i = 0; i < 300; i++) steady = Math.max(steady, step());
    expect(steady).toBeLessThanOrEqual(2);
  });

  test('a 3rd frame only runs when less than one frame of audio was queued at the start of the tick', () => {
    const starts: number[] = [], ran: number[] = [];
    for (let i = 0; i < 200; i++) {
      const ms = i % 5 === 0 ? 120 : FRAME_MS;
      clock.t += ms;
      audio.elapse(ms);
      starts.push(audio.buffered() / frameSamples(audio)); // the level the tick starts with
      ran.push(sched.tick());
    }
    const thirds = ran.map((n, i) => ({ n, start: starts[i] })).filter((t) => t.n === 3);
    expect(thirds.length).toBeGreaterThan(0);
    for (const t of thirds) expect(t.start).toBeLessThan(1);
    expect(Math.max(...ran)).toBeLessThanOrEqual(3);
    // and whenever a tick started with a frame or more queued, it ran at most 2
    ran.forEach((n, i) => { if (starts[i] >= 1) expect(n, `tick ${i}`).toBeLessThanOrEqual(2); });
  });

  for (const hz of [30, 60, 120, 144]) {
    test(`${hz} Hz ticks: pace is right and underruns stop after warm-up`, () => {
      const ms = 1000 / hz;
      for (let i = 0; i < hz * 2; i++) step(ms); // 2 s warm-up
      const u0 = audio.underruns(), f0 = core.frames;
      for (let i = 0; i < hz * 40; i++) step(ms);
      expect(audio.underruns() - u0, 'underruns after warm-up').toBe(0);
      const fps = (core.frames - f0) / 40;
      expect(fps).toBeGreaterThan(60.0);
      expect(fps).toBeLessThan(60.2);
    });
  }

  test('a 144 Hz display does not speed the game up', () => {
    for (let i = 0; i < 1440; i++) step(1000 / 144);
    expect(core.frames / 10).toBeGreaterThan(59.5);
    expect(core.frames / 10).toBeLessThan(61);
  });

  test('after a 10 s pause the scheduler runs at most 3 frames on resume (the 3rd only because the queue is empty)', () => {
    for (let i = 0; i < 30; i++) step();
    sched.pause();
    clock.t += 10_000;
    audio.elapse(10_000); // even if the sound card had drained everything meanwhile
    sched.start();
    const before = core.frames;
    clock.t += FRAME_MS;
    expect(sched.tick()).toBeLessThanOrEqual(3);
    expect(core.frames - before).toBeLessThanOrEqual(3);
  });

  test('does nothing while paused', () => {
    sched.pause();
    expect(step()).toBe(0);
    expect(core.frames).toBe(0);
  });
});

describe('visibility', () => {
  test('hidden pauses emulation and suspends audio; visible resumes both', async () => {
    step();
    sched.onVisibility(true);
    expect(sched.running).toBe(false);
    expect(audio.calls).toEqual(['suspend']);
    const frames = core.frames;
    step(5000);
    expect(core.frames).toBe(frames);
    sched.onVisibility(false);
    expect(sched.running).toBe(true);
    expect(audio.calls).toEqual(['suspend', 'resume']);
  });

  test('coming back resumes the audio whenever a game is loaded, even if it was paused or never ran visibly', () => {
    sched.pause(); // e.g. stopped in the debugger
    sched.onVisibility(true);
    sched.onVisibility(false);
    expect(sched.running).toBe(false);
    expect(audio.calls).toEqual(['suspend', 'resume']);
  });

  test('coming back before any game was loaded leaves the audio alone', () => {
    const fresh = new Scheduler(core, audio, clock.now);
    fresh.onVisibility(true);
    fresh.onVisibility(false);
    expect(audio.calls).toEqual(['suspend']);
  });

  test('coming back does not restart a game the player had paused', () => {
    sched.pause();
    sched.onVisibility(true);
    sched.onVisibility(false);
    expect(sched.running).toBe(false);
  });
});

describe('audio hand-off', () => {
  test('applies the master gain and clamps to [-1, 1]', () => {
    core.sampleValue = 0.5;
    step();
    expect(audio.pushed[0][0]).toBeCloseTo(0.5 * MASTER_GAIN, 6);
    audio.pushed.length = 0;
    core.sampleValue = 8;
    audio.level = 0;
    step();
    expect(Math.max(...audio.pushed[0])).toBe(1);
    core.sampleValue = -8;
    audio.level = 0;
    audio.pushed.length = 0;
    step();
    expect(Math.min(...audio.pushed[0])).toBe(-1);
  });
});

describe('failures', () => {
  test('a thrown error stops the loop and is reported, not rethrown', () => {
    core.throwOnFrame = true;
    expect(() => step()).not.toThrow();
    expect(sched.running).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/boom/);
  });

  test('a CPU halt stops the loop and shows the core message', () => {
    core.halt = { pc: 0x8000, opcode: 0x02, message: 'The game crashed the CPU: undefined opcode $02 at $8000.' };
    step();
    expect(sched.running).toBe(false);
    expect(errors).toEqual(['The game crashed the CPU: undefined opcode $02 at $8000.']);
  });

  test('start() after an error works again once the cause is gone', () => {
    core.throwOnFrame = true;
    step();
    core.throwOnFrame = false;
    sched.start();
    expect(step()).toBeGreaterThan(0);
  });
});

describe('reporting', () => {
  test('onFrame gets the work time and the number of frames run; onVideo fires only when a frame ran', () => {
    const seen: { ms: number; ran: number }[] = [];
    let videos = 0;
    sched = new Scheduler(core, audio, clock.now, { onFrame: (ms, ran) => seen.push({ ms, ran }), onVideo: () => videos++ });
    sched.start();
    step();
    expect(seen).toHaveLength(1);
    expect(seen[0].ran).toBe(3); // an empty queue gets the extra frame
    expect(videos).toBe(1);
    audio.level = 10 * frameSamples(audio); // plenty buffered: nothing to run
    step();
    expect(videos).toBe(1);
  });
});

describe('input polling', () => {
  test('beforeTick runs at the start of every tick, even one that runs no frame', () => {
    const order: string[] = [];
    sched = new Scheduler(core, audio, clock.now, { beforeTick: () => order.push('poll'), onVideo: () => order.push('draw') });
    sched.start();
    step();
    audio.level = 10 * frameSamples(audio);
    step();
    expect(order).toEqual(['poll', 'draw', 'poll']);
  });
});

describe('debugger stops', () => {
  test('a frame that ends on a breakpoint pauses the scheduler, reports it once and runs no more frames', () => {
    const stops: string[] = [];
    core.debug = { hitBreakpoint: () => core.frames === 2, lastBreak: () => ({ kind: 'exec' as const, value: 0xc5f5 }) } as unknown as Debug;
    sched = new Scheduler(core, audio, clock.now, { onBreak: (kind, value) => stops.push(`${kind}:${value}`) });
    sched.start();
    const ran = step(); // an empty queue allows 3 frames; the 2nd stops on the breakpoint
    expect(ran).toBe(2);
    expect(core.frames).toBe(2);
    expect(sched.running).toBe(false);
    expect(stops).toEqual(['exec:50677']);
    expect(step()).toBe(0); // paused: no frames
    expect(stops).toHaveLength(1);
  });

  test('a core with no debugger, or one that did not stop, runs as before', () => {
    core.debug = { hitBreakpoint: () => false, lastBreak: () => null } as unknown as Debug;
    sched = new Scheduler(core, audio, clock.now, { onBreak: () => { throw new Error('no stop expected'); } });
    sched.start();
    expect(step()).toBe(3);
    expect(sched.running).toBe(true);
  });
});
