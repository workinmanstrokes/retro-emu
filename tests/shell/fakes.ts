// Test doubles for the shell: a manual clock, an audio sink that drains with it, and a scripted core.
import type { Core, Debug, Frame, Halt, LoadResult } from '../../src/core/core';
import type { AudioOut } from '../../src/shell/audio';

export class Clock { t = 0; now = (): number => this.t; }

export class FakeAudio implements AudioOut {
  level = 0;
  suspended = false;
  calls: string[] = [];
  pushed: Float32Array[] = [];
  underrunCount = 0;
  private primed = false;
  private starving = false;
  constructor(readonly sampleRate = 48000) {}
  push(samples: Float32Array, n: number): void { this.pushed.push(samples.slice(0, n)); this.level += n; if (n > 0) this.primed = true; }
  buffered(): number { return this.level; }
  underruns(): number { return this.underrunCount; }
  async resume(): Promise<void> { this.suspended = false; this.calls.push('resume'); }
  async suspend(): Promise<void> { this.suspended = true; this.calls.push('suspend'); }
  /** The sound card consumes real time, but only while the context runs. */
  elapse(ms: number): void {
    if (this.suspended) return;
    const want = (ms * this.sampleRate) / 1000;
    if (want > this.level) {
      if (this.primed && !this.starving) this.underrunCount++; // one per starvation, like AudioRing
      this.starving = true;
      this.level = 0;
    } else {
      this.level -= want;
      this.starving = false;
    }
  }
}

export class FakeCore implements Core {
  readonly system = 'nes' as const;
  frames = 0;
  halt: Halt | null = null;
  throwOnFrame = false;
  debug?: Debug;
  sampleValue = 0.25;
  constructor(public samplesPerFrame = 800) {}
  load(): LoadResult { return { ok: true, title: 'x', detail: '' }; }
  reset(): void {}
  runFrame(): void {
    if (this.throwOnFrame) throw new Error('boom');
    this.frames++;
  }
  halted(): Halt | null { return this.halt; }
  frame(): Frame { return { width: 1, height: 1, pixels: new Uint32Array(1) }; }
  setSampleRate(): void {}
  drainAudio(out: Float32Array): number { const n = Math.min(out.length, this.samplesPerFrame); out.fill(this.sampleValue, 0, n); return n; }
  setButtons(): void {}
  saveState(): Uint8Array { return new Uint8Array(0); }
  loadState(): LoadResult { return { ok: true, title: '', detail: '' }; }
  batteryRam(): Uint8Array | null { return null; }
  loadBatteryRam(): void {}
  romId(): number { return 1; }
}
