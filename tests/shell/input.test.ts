import { describe, expect, test, vi } from 'vitest';
import { Button } from '../../src/nes/controller';
import { InputHub, dpadMask, gamepadMask, keyboardBit, sanitize } from '../../src/shell/input';
import { NES_LAYOUT } from '../../src/shell/layouts/nes';

const pad = (pressed: number[], axes = [0, 0]): { buttons: { pressed: boolean }[]; axes: number[] } => ({
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
  axes,
});

describe('keyboard', () => {
  test('arrows and WASD are the D-pad; Z/X are B/A; Enter is Start; Shift is Select', () => {
    expect(keyboardBit('ArrowUp')).toBe(Button.Up);
    expect(keyboardBit('KeyS')).toBe(Button.Down);
    expect(keyboardBit('KeyZ')).toBe(Button.B);
    expect(keyboardBit('KeyX')).toBe(Button.A);
    expect(keyboardBit('Enter')).toBe(Button.Start);
    expect(keyboardBit('ShiftRight')).toBe(Button.Select);
    expect(keyboardBit('KeyQ')).toBe(0);
  });
});

describe('standard gamepad mapping', () => {
  test('face buttons: bottom=B, right=A, left=B, top=A (the NES layout is two buttons wide)', () => {
    expect(gamepadMask(pad([0]))).toBe(Button.B);
    expect(gamepadMask(pad([1]))).toBe(Button.A);
    expect(gamepadMask(pad([2]))).toBe(Button.B);
    expect(gamepadMask(pad([3]))).toBe(Button.A);
  });
  test('back=Select, start=Start, d-pad buttons 12-15', () => {
    expect(gamepadMask(pad([8, 9]))).toBe(Button.Select | Button.Start);
    expect(gamepadMask(pad([12, 15]))).toBe(Button.Up | Button.Right);
    expect(gamepadMask(pad([13, 14]))).toBe(Button.Down | Button.Left);
  });
  test('left stick past the dead zone acts as the D-pad, inside it does not', () => {
    expect(gamepadMask(pad([], [0.2, -0.3]))).toBe(0);
    expect(gamepadMask(pad([], [0.8, 0]))).toBe(Button.Right);
    expect(gamepadMask(pad([], [-0.8, 0.9]))).toBe(Button.Left | Button.Down);
  });
  test('a pad with fewer buttons than the standard does not throw', () => {
    expect(gamepadMask({ buttons: [{ pressed: true }], axes: [] })).toBe(Button.B);
  });
});

describe('touch D-pad', () => {
  const R = 60;
  test('centre is a dead zone; the four directions and the diagonals', () => {
    expect(dpadMask(0, 0, R)).toBe(0);
    expect(dpadMask(8, -8, R)).toBe(0);
    expect(dpadMask(40, 0, R)).toBe(Button.Right);
    expect(dpadMask(-40, 3, R)).toBe(Button.Left);
    expect(dpadMask(2, -45, R)).toBe(Button.Up);
    expect(dpadMask(0, 45, R)).toBe(Button.Down);
    expect(dpadMask(35, -35, R)).toBe(Button.Right | Button.Up);
    expect(dpadMask(-35, 35, R)).toBe(Button.Left | Button.Down);
  });
});

describe('sanitize', () => {
  test('opposite directions cancel, as on a real pad', () => {
    expect(sanitize(Button.Left | Button.Right | Button.A)).toBe(Button.A);
    expect(sanitize(Button.Up | Button.Down | Button.Left)).toBe(Button.Left);
  });
});

describe('NES touch layout', () => {
  test('has D-pad, B, A, Select and Start, each a touch target of at least 48 px', () => {
    const ids = NES_LAYOUT.buttons.map((b) => b.id).sort();
    expect(ids).toEqual(['a', 'b', 'select', 'start']);
    expect(NES_LAYOUT.dpad.size).toBeGreaterThanOrEqual(48 * 2);
    for (const b of NES_LAYOUT.buttons) expect(b.minSize, b.id).toBeGreaterThanOrEqual(48);
    expect(NES_LAYOUT.buttons.find((b) => b.id === 'a')?.bit).toBe(Button.A);
  });
});

describe('InputHub', () => {
  test('a touch pressed and released between two frames is still seen by the next frame', () => {
    const seen: number[] = [];
    const hub = new InputHub((m) => seen.push(m));
    hub.setTouch(Button.Start);
    hub.setTouch(0); // finger lifted before any frame ran
    expect(seen[seen.length - 1]).toBe(Button.Start); // held for the frame
    hub.frameDone();
    expect(seen[seen.length - 1]).toBe(0); // released once a frame has had the chance to read it
  });

  test('a press that lasted through a frame releases at once', () => {
    const seen: number[] = [];
    const hub = new InputHub((m) => seen.push(m));
    hub.setTouch(Button.A);
    hub.frameDone();
    hub.setTouch(0);
    expect(seen[seen.length - 1]).toBe(0);
  });

  test('a held button stays held across frames, and an idle frame changes nothing', () => {
    const seen: number[] = [];
    const hub = new InputHub((m) => seen.push(m));
    hub.setTouch(Button.B);
    hub.frameDone(); hub.frameDone();
    expect(seen).toEqual([Button.B]);
  });

  test('with no frames running (no game, or paused) a latched press still lets go after 50 ms', () => {
    vi.useFakeTimers();
    try {
      const seen: number[] = [];
      const hub = new InputHub((m) => seen.push(m));
      hub.setTouch(Button.A);
      hub.setTouch(0);
      expect(seen[seen.length - 1]).toBe(Button.A);
      vi.advanceTimersByTime(50);
      expect(seen[seen.length - 1]).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});
