import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, test } from 'vitest';
import { createStore, watchBattery, type Store } from '../../src/shell/storage';

let store: Store;
beforeEach(() => { store = createStore(new IDBFactory()); });

describe('battery and states', () => {
  test('battery RAM round-trips per game', async () => {
    await store.saveBattery(7, Uint8Array.of(1, 2, 3));
    expect(await store.loadBattery(7)).toEqual(Uint8Array.of(1, 2, 3));
    expect(await store.loadBattery(8)).toBeNull();
  });
  test('states are kept per game and slot', async () => {
    await store.saveState(7, 1, Uint8Array.of(9));
    await store.saveState(7, 2, Uint8Array.of(8));
    await store.saveState(8, 1, Uint8Array.of(7));
    expect(await store.loadState(7, 1)).toEqual(Uint8Array.of(9));
    expect(await store.loadState(7, 2)).toEqual(Uint8Array.of(8));
    expect(await store.loadState(8, 1)).toEqual(Uint8Array.of(7));
    expect(await store.loadState(8, 2)).toBeNull();
  });
  test('saving again overwrites', async () => {
    await store.saveBattery(7, Uint8Array.of(1));
    await store.saveBattery(7, Uint8Array.of(2));
    expect(await store.loadBattery(7)).toEqual(Uint8Array.of(2));
  });
  test('the database is retro-emu version 1', async () => {
    await store.saveBattery(1, Uint8Array.of(1));
    const idb = (store as any).idb as IDBFactory;
    const dbs = await idb.databases();
    expect(dbs).toEqual([{ name: 'retro-emu', version: 1 }]);
  });
});

describe('recent ROMs', () => {
  test('newest first, de-duplicated by content, capped at 8', async () => {
    for (let i = 0; i < 10; i++) await store.rememberRom(`game${i}.nes`, Uint8Array.of(i), 100 + i);
    await store.rememberRom('renamed.nes', Uint8Array.of(5), 200); // same bytes as game5
    const list = await store.recentRoms();
    expect(list).toHaveLength(8);
    expect(list[0].name).toBe('renamed.nes');
    expect(list.map((r) => r.name)).not.toContain('game5.nes');
    expect(list[1].name).toBe('game9.nes');
  });
  test('a remembered ROM can be loaded back by id', async () => {
    await store.rememberRom('a.nes', Uint8Array.of(4, 5, 6), 1);
    const [r] = await store.recentRoms();
    expect(await store.loadRom(r.id)).toEqual({ name: 'a.nes', bytes: Uint8Array.of(4, 5, 6) });
    expect(await store.loadRom('nope')).toBeNull();
  });
});

describe('watchBattery', () => {
  const target = (): EventTarget & { visibilityState?: string } => new EventTarget();
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

  test('writes the cartridge RAM when the page becomes hidden', async () => {
    const doc = target(), win = target();
    doc.visibilityState = 'visible';
    const ram = Uint8Array.of(5, 5, 5);
    watchBattery(store, () => ({ id: 42, ram }), doc, win);
    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(await store.loadBattery(42)).toBeNull(); // still visible: nothing written
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(await store.loadBattery(42)).toEqual(Uint8Array.of(5, 5, 5));
  });

  test('writes on pagehide too, and copies the RAM at that moment', async () => {
    const doc = target(), win = target();
    const ram = Uint8Array.of(1, 1);
    watchBattery(store, () => ({ id: 3, ram }), doc, win);
    win.dispatchEvent(new Event('pagehide'));
    ram[0] = 99; // the game keeps running after the call
    await flush();
    expect(await store.loadBattery(3)).toEqual(Uint8Array.of(1, 1));
  });

  test('does nothing for a game without battery RAM', async () => {
    const doc = target(), win = target();
    watchBattery(store, () => null, doc, win);
    win.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(await store.loadBattery(1)).toBeNull();
  });
});
