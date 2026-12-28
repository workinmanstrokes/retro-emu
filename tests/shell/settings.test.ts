import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from '../../src/shell/settings';

describe('control settings', () => {
  it('defaults when nothing is stored', () => {
    expect(loadSettings({ getItem: () => null, setItem: () => {} })).toEqual(DEFAULT_SETTINGS);
  });
  it('clamps out-of-range values instead of trusting storage', () => {
    expect(sanitizeSettings({ scale: 9, opacity: 0, lift: -5, haptics: 'yes' }))
      .toEqual({ scale: 1.4, opacity: 0.35, lift: 0, haptics: true });
    expect(sanitizeSettings({ scale: 0.1, opacity: 2, lift: 500, haptics: false }))
      .toEqual({ scale: 0.8, opacity: 1, lift: 64, haptics: false });
  });
  it('survives corrupt stored JSON', () => {
    expect(loadSettings({ getItem: () => '{nope', setItem: () => {} })).toEqual(DEFAULT_SETTINGS);
  });
  it('round-trips through storage so settings persist across reopen', () => {
    const box = new Map<string, string>();
    const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => { box.set(k, v); } };
    saveSettings(store, { scale: 1.2, opacity: 0.6, lift: 24, haptics: false });
    expect(loadSettings(store)).toEqual({ scale: 1.2, opacity: 0.6, lift: 24, haptics: false });
  });
});
