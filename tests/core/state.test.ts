import { expect, test } from 'vitest';
import { packState, unpackState } from '../../src/core/state';

test('round-trips a state for the same game', () => {
  const body = new Uint8Array([1, 2, 3]);
  const r = unpackState(packState('nes', 0xdeadbeef, body), 'nes', 0xdeadbeef);
  expect(r).toEqual({ ok: true, body });
});
test('refuses a state from another game', () => {
  const r = unpackState(packState('nes', 1, new Uint8Array(4)), 'nes', 2);
  expect(r.ok).toBe(false);
  expect((r as any).error).toBe('This save is from a different game.');
});
test('refuses another system, a bad magic and a newer version', () => {
  const s = packState('snes', 1, new Uint8Array(1));
  expect(unpackState(s, 'nes', 1).ok).toBe(false);
  expect(unpackState(new Uint8Array(12), 'nes', 1).ok).toBe(false);
  const v2 = s.slice();
  v2[4] = 2;
  expect(unpackState(v2, 'snes', 1).ok).toBe(false);
});
