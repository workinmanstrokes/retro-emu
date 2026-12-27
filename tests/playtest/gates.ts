// Which playtest assertions apply (ruling R9). The hard gate is the emulator's own work per animation tick: it is
// what the emulator controls. The gap between animation frames also depends on the browser and the PC, so it is
// always measured and printed but only asserted when PLAYTEST_STRICT=1 (run that on a quiet machine or in CI).
// A recording run (PLAYTEST_RECORD=1) asserts no stall at all: the trace's screenshot capture stalls the page itself
// (measured: tick work up to 340 ms and gaps up to 1.3 s while recording). Run without recording to gate.
export const MAX_TICK_WORK_MS = 100;
export const MAX_FRAME_GAP_MS = 100;

export interface PlaytestMode { strict: boolean; record: boolean }
export interface Measured { tickWorkMs: number; frameGapMs: number }

export function playtestMode(env: Record<string, string | undefined>): PlaytestMode {
  return { strict: env.PLAYTEST_STRICT === '1', record: env.PLAYTEST_RECORD === '1' };
}

export function checkPlaytest(m: Measured, mode: PlaytestMode): { failures: string[]; notes: string[] } {
  const failures: string[] = [];
  const notes: string[] = [];
  if (m.tickWorkMs >= MAX_TICK_WORK_MS) {
    if (mode.record) notes.push(`emulator tick work ${m.tickWorkMs.toFixed(1)} ms is over ${MAX_TICK_WORK_MS} but not asserted while recording`);
    else failures.push(`emulator tick work ${m.tickWorkMs.toFixed(1)} ms (limit ${MAX_TICK_WORK_MS})`);
  }
  const gapAsserted = mode.strict && !mode.record;
  if (m.frameGapMs >= MAX_FRAME_GAP_MS) {
    if (gapAsserted) failures.push(`frame gap ${m.frameGapMs.toFixed(1)} ms (limit ${MAX_FRAME_GAP_MS}, strict)`);
    else notes.push(`frame gap ${m.frameGapMs.toFixed(1)} ms is over ${MAX_FRAME_GAP_MS} but not asserted (set PLAYTEST_STRICT=1, without PLAYTEST_RECORD, to assert it)`);
  }
  return { failures, notes };
}
