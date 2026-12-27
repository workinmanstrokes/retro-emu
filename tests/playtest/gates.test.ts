import { describe, expect, test } from 'vitest';
import { checkPlaytest, playtestMode } from './gates';

const ok = { tickWorkMs: 40, frameGapMs: 90 };

describe('playtest gates (ruling R9)', () => {
  test('default mode gates on the emulator tick work only; a long frame gap is reported, not failed', () => {
    const r = checkPlaytest({ tickWorkMs: 40, frameGapMs: 600 }, playtestMode({}));
    expect(r.failures).toEqual([]);
    expect(r.notes.join(' ')).toContain('600');
  });

  test('default mode fails when the emulator itself takes 100 ms or more in a tick', () => {
    const r = checkPlaytest({ tickWorkMs: 100, frameGapMs: 10 }, playtestMode({}));
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]).toMatch(/tick work/);
  });

  test('PLAYTEST_STRICT=1 also fails a frame gap of 100 ms or more', () => {
    const strict = playtestMode({ PLAYTEST_STRICT: '1' });
    expect(checkPlaytest(ok, strict).failures).toEqual([]);
    const r = checkPlaytest({ tickWorkMs: 40, frameGapMs: 100.2 }, strict);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]).toMatch(/frame gap/);
  });

  test('a recording run asserts no stall at all, even when strict (the trace capture itself stalls the page)', () => {
    const m = playtestMode({ PLAYTEST_STRICT: '1', PLAYTEST_RECORD: '1' });
    expect(m.record).toBe(true);
    const r = checkPlaytest({ tickWorkMs: 340, frameGapMs: 900 }, m);
    expect(r.failures).toEqual([]);
    expect(r.notes.join(' ')).toContain('340');
  });

  test('only the exact value 1 turns a mode on', () => {
    expect(playtestMode({ PLAYTEST_STRICT: '0' }).strict).toBe(false);
    expect(playtestMode({ PLAYTEST_STRICT: 'true' }).strict).toBe(false);
    expect(playtestMode({ PLAYTEST_STRICT: '1' }).strict).toBe(true);
  });

  test('underruns without a stall to explain them fail, with a stall they are reported; strict always fails', () => {
    const quiet = checkPlaytest({ tickWorkMs: 10, frameGapMs: 30, underruns: 2 }, playtestMode({}));
    expect(quiet.failures).toHaveLength(1);
    expect(quiet.failures[0]).toMatch(/underruns/);
    const stalled = checkPlaytest({ tickWorkMs: 10, frameGapMs: 80, underruns: 2 }, playtestMode({}));
    expect(stalled.failures).toEqual([]);
    expect(stalled.notes.join(' ')).toMatch(/underruns/);
    expect(checkPlaytest({ tickWorkMs: 10, frameGapMs: 80, underruns: 2 }, playtestMode({ PLAYTEST_STRICT: '1' })).failures).toHaveLength(1);
    expect(checkPlaytest({ tickWorkMs: 10, frameGapMs: 80, underruns: 0 }, playtestMode({ PLAYTEST_STRICT: '1' })).failures).toEqual([]);
  });
});
