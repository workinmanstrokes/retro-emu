// What the player does to the current game: open a ROM, save and load states, reset. Every outcome becomes
// a `Notice` shown as-is; a refusal never touches the running game.
import type { Core } from '../core/core';
import type { Store } from './storage';

export interface Notice { kind: 'info' | 'warn' | 'error'; text: string }

export const STORAGE_WARNING = 'Saved games are unavailable on this device right now.';
interface Pace { readonly running: boolean; start(): void; pause(): void; unlockAudio?(): void }

export class Session {
  private hasGame = false;
  /** True when the stored battery save could not be read: the game runs on blank RAM that must never replace it. */
  private batteryUnsafe = false;
  /** Called after a game is loaded (title shown, layout chosen). */
  onLoaded?: (name: string, detail: string) => void;
  /** Called after a save state is loaded. */
  onStateLoaded?: (slot: number) => void;

  constructor(private readonly core: Core, private readonly store: Store, private readonly pace: Pace, private readonly notify: (n: Notice) => void) {}

  get loaded(): boolean { return this.hasGame; }

  /** What the page-hide handler should write: the current game's cartridge RAM, if it has any. */
  battery(): { id: number; ram: Uint8Array | null } | null {
    return this.hasGame && !this.batteryUnsafe ? { id: this.core.romId(), ram: this.core.batteryRam() } : null;
  }

  async flushBattery(): Promise<void> {
    const b = this.battery();
    if (b?.ram) await this.store.saveBattery(b.id, b.ram);
  }

  /** Runs a storage call; a failure (disk full, blocked, private mode) is remembered, never thrown. */
  private async soft<T>(failed: { v: boolean }, fn: () => Promise<T>): Promise<T | undefined> {
    try { return await fn(); } catch { failed.v = true; return undefined; }
  }

  async openRom(name: string, bytes: Uint8Array): Promise<boolean> {
    const failed = { v: false }; // storage trouble is a warning: the game still opens
    await this.soft(failed, () => this.flushBattery());
    const wasRunning = this.pace.running;
    this.pace.pause();
    let r: ReturnType<Core['load']>;
    try {
      r = this.core.load(bytes);
    } catch (e) {
      if (wasRunning) this.pace.start();
      this.notify({ kind: 'error', text: `Couldn't open that file: ${e instanceof Error ? e.message : String(e)}` });
      return false;
    }
    if (!r.ok) {
      if (wasRunning) this.pace.start(); // the old game is still loaded and keeps going
      this.notify({ kind: 'error', text: r.error });
      return false;
    }
    this.hasGame = true;
    const loadFailed = { v: false };
    const saved = await this.soft(loadFailed, () => this.store.loadBattery(this.core.romId()));
    if (saved) await this.soft(loadFailed, async () => this.core.loadBatteryRam(saved));
    this.batteryUnsafe = loadFailed.v;
    if (loadFailed.v) failed.v = true;
    await this.soft(failed, () => this.store.rememberRom(name, bytes));
    this.pace.start(); // the game is loaded: nothing after this may leave it paused
    this.pace.unlockAudio?.(); // opening a file is a user gesture: the sound may start now
    try {
      this.notify({ kind: 'info', text: `Loaded ${name}.` });
      this.onLoaded?.(name, r.detail);
    } catch (e) {
      this.notify({ kind: 'error', text: `Something went wrong after loading: ${e instanceof Error ? e.message : String(e)}` });
      return true;
    }
    if (failed.v) this.notify({ kind: 'warn', text: STORAGE_WARNING });
    return true;
  }

  async openRecent(id: string): Promise<boolean> {
    const rom = await this.store.loadRom(id);
    if (!rom) { this.notify({ kind: 'error', text: 'That game is no longer stored. Open the file again.' }); return false; }
    return this.openRom(rom.name, rom.bytes);
  }

  async saveState(slot: number): Promise<void> {
    if (!this.hasGame) return this.notify({ kind: 'error', text: 'Open a game first.' });
    try {
      await this.store.saveState(this.core.romId(), slot, this.core.saveState());
      this.notify({ kind: 'info', text: `Saved to slot ${slot}.` });
    } catch (e) {
      this.notify({ kind: 'error', text: `Couldn't save: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  async loadState(slot: number): Promise<void> {
    if (!this.hasGame) return this.notify({ kind: 'error', text: 'Open a game first.' });
    try {
      const data = await this.store.loadState(this.core.romId(), slot);
      if (!data) return this.notify({ kind: 'error', text: `Slot ${slot} is empty.` });
      const r = this.core.loadState(data);
      if (!r.ok) return this.notify({ kind: 'error', text: r.error });
      this.onStateLoaded?.(slot);
      this.notify({ kind: 'info', text: `Loaded slot ${slot}.` });
    } catch (e) {
      this.notify({ kind: 'error', text: `Couldn't load: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  reset(hard: boolean): void {
    if (!this.hasGame) return;
    this.core.reset(hard);
    this.pace.start(); // also brings back a game that stopped on an error
    this.notify({ kind: 'info', text: hard ? 'Power cycled.' : 'Reset.' });
  }
}
