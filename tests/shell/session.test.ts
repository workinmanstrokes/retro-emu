import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, test } from 'vitest';
import { Nes } from '../../src/nes/nes';
import { Scheduler } from '../../src/shell/scheduler';
import { Session, type Notice } from '../../src/shell/session';
import { createStore, type Store } from '../../src/shell/storage';
import { buildRom } from '../nes/harness';
import { Clock, FakeAudio } from './fakes';

const gameA = (): Uint8Array => buildRom({ prg: [0x4c, 0x00, 0x80], flags6: 2 }); // battery
const gameB = (): Uint8Array => buildRom({ prg: [0xea, 0x4c, 0x00, 0x80] });

let nes: Nes, store: Store & { idb: IDBFactory }, sched: Scheduler, session: Session, notices: Notice[];
const last = (): Notice => notices[notices.length - 1];

beforeEach(() => {
  nes = new Nes();
  store = createStore(new IDBFactory());
  sched = new Scheduler(nes, new FakeAudio(), new Clock().now);
  notices = [];
  session = new Session(nes, store, sched, (n) => notices.push(n));
});

describe('opening ROMs', () => {
  test('a file that is not a ROM is explained, and nothing starts', async () => {
    expect(await session.openRom('notes.txt', new TextEncoder().encode('hello hello hello hello'))).toBe(false);
    expect(last().kind).toBe('error');
    expect(last().text).toMatch(/isn't an NES ROM/);
    expect(sched.running).toBe(false);
  });

  test('an unsupported mapper is named, and the game that was running keeps running', async () => {
    await session.openRom('a.nes', gameA());
    const id = nes.romId();
    expect(await session.openRom('m9.nes', buildRom({ mapper: 9 }))).toBe(false);
    expect(last().text).toMatch(/Mapper 9/);
    expect(nes.romId()).toBe(id);
    expect(sched.running).toBe(true);
  });

  test('a good ROM starts, is remembered, and gets its battery save back', async () => {
    const bytes = gameA();
    await session.openRom('a.nes', bytes);
    expect(sched.running).toBe(true);
    expect(notices.at(-1)?.kind).toBe('info');
    nes.batteryRam()![0] = 0x42;
    await session.flushBattery();
    await session.openRom('b.nes', gameB());
    expect(nes.batteryRam()).toBeNull();
    await session.openRom('a-again.nes', bytes);
    expect(nes.batteryRam()![0]).toBe(0x42);
    expect((await store.recentRoms()).map((r) => r.name)).toEqual(['a-again.nes', 'b.nes']);
  });

  test('switching games saves the old game\'s battery RAM first', async () => {
    await session.openRom('a.nes', gameA());
    const idA = nes.romId();
    nes.batteryRam()![5] = 0x77;
    await session.openRom('b.nes', gameB());
    expect((await store.loadBattery(idA))![5]).toBe(0x77);
  });
});

describe('save states', () => {
  beforeEach(async () => { await session.openRom('a.nes', gameA()); });

  test('save then load restores the exact state', async () => {
    for (let i = 0; i < 3; i++) nes.runFrame();
    await session.saveState(1);
    expect(last()).toEqual({ kind: 'info', text: 'Saved to slot 1.' });
    const snapshot = nes.saveState();
    for (let i = 0; i < 5; i++) nes.runFrame();
    expect(nes.saveState()).not.toEqual(snapshot);
    await session.loadState(1);
    expect(last()).toEqual({ kind: 'info', text: 'Loaded slot 1.' });
    expect(nes.saveState()).toEqual(snapshot);
  });

  test('an empty slot says so', async () => {
    await session.loadState(2);
    expect(last()).toEqual({ kind: 'error', text: 'Slot 2 is empty.' });
  });

  test('loading a state from another game shows "This save is from a different game." and keeps playing', async () => {
    const idA = nes.romId();
    const other = new Nes();
    other.load(gameB());
    await store.saveState(idA, 3, other.saveState()); // e.g. a state file copied between games
    nes.runFrame();
    const before = nes.saveState();
    await session.loadState(3);
    expect(last()).toEqual({ kind: 'error', text: 'This save is from a different game.' });
    expect(sched.running).toBe(true);
    expect(nes.romId()).toBe(idA);
    expect(nes.saveState()).toEqual(before); // the running game is untouched
  });

  test('a damaged save is refused with its message and the game is untouched', async () => {
    const good = nes.saveState();
    await store.saveState(nes.romId(), 1, good.slice(0, good.length - 9));
    await session.loadState(1);
    expect(last()).toEqual({ kind: 'error', text: 'This save file is damaged.' });
    expect(sched.running).toBe(true);
  });

  test('a save from an older format is refused with its message', async () => {
    const old = nes.saveState();
    old[4] = 0; old[5] = 0;
    await store.saveState(nes.romId(), 1, old);
    await session.loadState(1);
    expect(last()).toEqual({ kind: 'error', text: 'This save was made by an older version of the app.' });
  });

  test('with no game loaded, saving and loading ask for a game', async () => {
    const empty = new Session(new Nes(), store, sched, (n) => notices.push(n));
    await empty.saveState(1);
    expect(last()).toEqual({ kind: 'error', text: 'Open a game first.' });
  });
});

describe('reset', () => {
  test('reset restarts a game that had crashed', async () => {
    await session.openRom('crash.nes', buildRom({ prg: [0x02] })); // JAM
    nes.runFrame();
    expect(nes.halted()).not.toBeNull();
    sched.pause();
    session.reset(false);
    expect(nes.halted()).toBeNull();
    expect(sched.running).toBe(true);
  });
});

describe('a battery save that could not be loaded is never overwritten', () => {
  const failingLoad = (): Store => ({ ...store, loadBattery: () => Promise.reject(new Error('blocked')) });

  test('flush and the page-hide handler skip that game, so the stored copy survives', async () => {
    const probe = new Nes();
    probe.load(gameA());
    await store.saveBattery(probe.romId(), new Uint8Array(8192).fill(0x5a)); // the real save
    const s2 = new Session(nes, failingLoad(), sched, (n) => notices.push(n));
    expect(await s2.openRom('a.nes', gameA())).toBe(true); // runs with blank cartridge RAM
    expect(last().kind).toBe('warn');
    expect(s2.battery()).toBeNull();
    await s2.flushBattery();
    expect((await store.loadBattery(probe.romId()))![0]).toBe(0x5a);
  });

  test('opening another game, then going back to a load that works, flushes normally again', async () => {
    const s2 = new Session(nes, failingLoad(), sched, () => {});
    await s2.openRom('a.nes', gameA());
    await s2.openRom('a.nes', gameA()); // still failing
    const s3 = new Session(nes, store, sched, () => {});
    await s3.openRom('a.nes', gameA());
    expect(s3.battery()?.ram).not.toBeNull();
  });
});

describe('sound on the first game', () => {
  test('opening a ROM resumes the audio (the tap on the file chooser is the user gesture)', async () => {
    const audio = new FakeAudio();
    const sc = new Scheduler(nes, audio, new Clock().now);
    const s2 = new Session(nes, store, sc, () => {});
    await s2.openRom('a.nes', gameA());
    expect(audio.calls).toContain('resume');
  });
});

describe('storage that fails (full, blocked, private mode)', () => {
  const WARNING = 'Saved games are unavailable on this device right now.';
  const broken = (which: 'saveBattery' | 'loadBattery' | 'rememberRom'): Store => ({
    ...store,
    [which]: () => Promise.reject(new Error('QuotaExceededError')),
  });
  let loadedNames: string[];
  const withStore = (st: Store): Session => {
    const x = new Session(nes, st, sched, (n) => notices.push(n));
    loadedNames = [];
    x.onLoaded = (n) => loadedNames.push(n);
    return x;
  };

  test('flushing the old game\'s battery fails: the next game still opens and starts', async () => {
    const s2 = withStore(broken('saveBattery'));
    expect(await s2.openRom('a.nes', gameA())).toBe(true); // a game with battery RAM is loaded
    expect(await s2.openRom('b.nes', gameB())).toBe(true); // flushing a's RAM throws on the way out
    expect(sched.running).toBe(true);
    expect(loadedNames).toEqual(['a.nes', 'b.nes']);
    expect(last()).toEqual({ kind: 'warn', text: WARNING });
  });

  test('loading the battery save fails: the game starts without it', async () => {
    const s2 = withStore(broken('loadBattery'));
    expect(await s2.openRom('a.nes', gameA())).toBe(true);
    expect(sched.running).toBe(true);
    expect(loadedNames).toEqual(['a.nes']);
    expect(last()).toEqual({ kind: 'warn', text: WARNING });
  });

  test('remembering the ROM fails after the core loaded: the game still starts and onLoaded runs', async () => {
    const s2 = withStore(broken('rememberRom'));
    expect(await s2.openRom('a.nes', gameA())).toBe(true);
    expect(sched.running).toBe(true);
    expect(loadedNames).toEqual(['a.nes']);
    expect(nes.romId()).not.toBe(0);
    expect(notices.some((n) => n.text.startsWith("Couldn't open"))).toBe(false);
    expect(last()).toEqual({ kind: 'warn', text: WARNING });
  });

  test('restoring the battery RAM throws: the game still starts and shows the soft warning', async () => {
    const probe = new Nes();
    probe.load(gameA());
    await store.saveBattery(probe.romId(), new Uint8Array(8192).fill(1));
    nes.loadBatteryRam = () => { throw new Error('RAM size mismatch'); };
    const s2 = withStore(store);
    expect(await s2.openRom('a.nes', gameA())).toBe(true);
    expect(sched.running).toBe(true);
    expect(loadedNames).toEqual(['a.nes']);
    expect(last()).toEqual({ kind: 'warn', text: WARNING });
  });

  test('a throwing onLoaded hook still leaves the game running and shows an error, not an unhandled rejection', async () => {
    const s2 = withStore(store);
    s2.onLoaded = () => { throw new Error('ui broke'); };
    await expect(s2.openRom('a.nes', gameA())).resolves.toBe(true);
    expect(sched.running).toBe(true);
    expect(last().kind).toBe('error');
    expect(last().text).toMatch(/ui broke/);
  });

  test('the warning is shown once per open, not once per failing call', async () => {
    const s2 = withStore({ ...store, saveBattery: () => Promise.reject(new Error('x')), loadBattery: () => Promise.reject(new Error('x')), rememberRom: () => Promise.reject(new Error('x')) });
    await s2.openRom('a.nes', gameA());
    await s2.openRom('b.nes', gameB());
    expect(notices.filter((n) => n.kind === 'warn')).toHaveLength(2);
  });
});
