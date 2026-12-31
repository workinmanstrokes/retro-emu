// Saves live in IndexedDB database `retro-emu` (version 1): battery RAM per game, save states per game and
// slot, and the last few ROMs the player opened (their own files, kept in their own browser only).
import { crc32 } from '../core/crc32';

export const MAX_RECENT = 8;
export interface RecentRom { id: string; name: string; size: number; when: number }

export interface Store {
  saveBattery(romId: number, data: Uint8Array): Promise<void>;
  loadBattery(romId: number): Promise<Uint8Array | null>;
  saveState(romId: number, slot: number, data: Uint8Array): Promise<void>;
  loadState(romId: number, slot: number): Promise<Uint8Array | null>;
  rememberRom(name: string, bytes: Uint8Array, when?: number): Promise<void>;
  recentRoms(): Promise<RecentRom[]>;
  loadRom(id: string): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** Removes a stored ROM from the library. Battery saves and save states are kept. */
  deleteRom?(id: string): Promise<void>;
}

const BATTERY = 'battery', STATES = 'states', ROMS = 'roms';

const wrap = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

export function createStore(idb: IDBFactory): Store & { idb: IDBFactory } {
  let opened: Promise<IDBDatabase> | null = null;
  const db = (): Promise<IDBDatabase> => (opened ??= new Promise((resolve, reject) => {
    const req = idb.open('retro-emu', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(BATTERY);
      req.result.createObjectStore(STATES);
      req.result.createObjectStore(ROMS, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = null; reject(req.error); };
  }));

  async function put(store: string, key: IDBValidKey | undefined, value: unknown): Promise<void> {
    const tx = (await db()).transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    return done(tx);
  }
  async function get<T>(store: string, key: IDBValidKey): Promise<T | null> {
    const r = await wrap((await db()).transaction(store).objectStore(store).get(key));
    return (r as T | undefined) ?? null;
  }
  const copy = (d: Uint8Array): Uint8Array => d.slice(); // the caller's buffer may change under us

  return {
    idb,
    saveBattery: (id, data) => put(BATTERY, id, copy(data)),
    loadBattery: (id) => get<Uint8Array>(BATTERY, id),
    saveState: (id, slot, data) => put(STATES, `${id}:${slot}`, copy(data)),
    loadState: (id, slot) => get<Uint8Array>(STATES, `${id}:${slot}`),

    async rememberRom(name, bytes, when = Date.now()) {
      const d = await db();
      const tx = d.transaction(ROMS, 'readwrite');
      const os = tx.objectStore(ROMS);
      os.put({ id: crc32(bytes).toString(16), name, bytes: copy(bytes), when });
      const all = await wrap(os.getAll());
      all.sort((a, b) => b.when - a.when);
      for (const old of all.slice(MAX_RECENT)) os.delete(old.id);
      return done(tx);
    },

    async recentRoms() {
      const all = await wrap((await db()).transaction(ROMS).objectStore(ROMS).getAll());
      return all.sort((a, b) => b.when - a.when).map((r) => ({ id: r.id, name: r.name, size: r.bytes.length, when: r.when }));
    },

    async deleteRom(id) {
      const tx = (await db()).transaction(ROMS, 'readwrite');
      tx.objectStore(ROMS).delete(id);
      return done(tx);
    },

    async loadRom(id) {
      const r = await get<{ name: string; bytes: Uint8Array }>(ROMS, id);
      return r ? { name: r.name, bytes: r.bytes } : null;
    },
  };
}

let shared: Store | null = null;
const defaultStore = (): Store => (shared ??= createStore(indexedDB));
export const saveBattery = (romId: number, data: Uint8Array): Promise<void> => defaultStore().saveBattery(romId, data);
export const loadBattery = (romId: number): Promise<Uint8Array | null> => defaultStore().loadBattery(romId);
export const saveState = (romId: number, slot: number, data: Uint8Array): Promise<void> => defaultStore().saveState(romId, slot, data);
export const loadState = (romId: number, slot: number): Promise<Uint8Array | null> => defaultStore().loadState(romId, slot);
export const recentRoms = (): Promise<RecentRom[]> => defaultStore().recentRoms();
export const rememberRom = (name: string, bytes: Uint8Array): Promise<void> => defaultStore().rememberRom(name, bytes);

/** Writes the cartridge RAM the moment the page is hidden or closed, and periodically when requested, so an abrupt exit loses nothing. */
export function watchBattery(
  store: Pick<Store, 'saveBattery'>,
  current: () => { id: number; ram: Uint8Array | null } | null,
  doc: EventTarget & { visibilityState?: string },
  win: EventTarget,
  onError?: (err: unknown) => void,
  intervalMs?: number,
): void {
  const flush = (): void => {
    const c = current();
    if (c?.ram) void store.saveBattery(c.id, c.ram).catch((err) => onError?.(err));
  };
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') flush(); });
  win.addEventListener('pagehide', flush);
  if (intervalMs && intervalMs > 0) setInterval(flush, intervalMs);
}
