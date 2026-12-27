import { expect, test } from 'vitest';
import { packState, unpackState } from '../../src/core/state';
import { Nes } from '../../src/nes/nes';
import { buildRom } from '../nes/harness';

const errorOf = (r: ReturnType<typeof unpackState>): string => (r.ok ? 'ok' : r.error);

test('round-trips a state for the same game', () => {
  const body = new Uint8Array([1, 2, 3]);
  const r = unpackState(packState('nes', 0xdeadbeef, body), 'nes', 0xdeadbeef);
  expect(r).toEqual({ ok: true, body });
});
test('refuses a state from another game', () => {
  expect(errorOf(unpackState(packState('nes', 1, new Uint8Array(4)), 'nes', 2))).toBe('This save is from a different game.');
});
test('refuses another system with its message', () => {
  const s = packState('snes', 1, new Uint8Array(1));
  expect(errorOf(unpackState(s, 'nes', 1))).toBe('This save is from a different console.');
});
test('refuses a bad magic and a short file with its message', () => {
  expect(errorOf(unpackState(new Uint8Array(12), 'nes', 1))).toBe("This file isn't a save state from this app.");
  expect(errorOf(unpackState(new Uint8Array(3), 'nes', 1))).toBe("This file isn't a save state from this app.");
});
test('refuses a newer format version with its message', () => {
  const v2 = packState('nes', 1, new Uint8Array(1));
  v2[4] = 2;
  expect(errorOf(unpackState(v2, 'nes', 1))).toBe('This save was made by a newer version of the app.');
});
test('refuses format version 0 (older than any released format) with its message', () => {
  const v0 = packState('nes', 1, new Uint8Array(1));
  v0[4] = 0;
  v0[5] = 0;
  expect(errorOf(unpackState(v0, 'nes', 1))).toBe('This save was made by an older version of the app.');
});
test('Nes.loadState reports a truncated body as damaged and leaves the running game alone', () => {
  const nes = new Nes();
  expect(nes.load(buildRom()).ok).toBe(true);
  nes.runFrame();
  const good = nes.saveState();
  const cut = good.slice(0, good.length - 5);
  const r = nes.loadState(cut);
  expect(r).toEqual({ ok: false, error: 'This save file is damaged.' });
  expect(nes.loadState(good).ok).toBe(true);
});
