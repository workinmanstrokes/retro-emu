// Paces the emulator by the sound card: frames run only while the audio queue holds fewer than
// TARGET_FRAMES of sound, so the game follows the audio clock (no drift, no crackle). At most
// MAX_FRAMES_PER_TICK (3 only when the queue is nearly empty) run per animation tick, so a stall or a pause can never turn into a burst of catch-up
// frames. Allocation-free per tick: the drain buffer is reused.
import type { BreakKind, Core } from '../core/core';
import { REGIONS } from '../core/region';
import type { AudioOut } from './audio';

export const MASTER_GAIN = 0.5; // the APU's filtered output is about +-1 unscaled
export const TARGET_FRAMES = 3; // keep 3-4 frames of audio queued (the floor is 2: the tick consumed one)
export const MAX_FRAMES_PER_TICK = 2;
/** A 3rd frame in one tick is allowed only when less than one frame of audio was queued at the start of the
 * tick (judged before the tick's own frames add sound): at 30 Hz ticks two
 * frames make slightly less sound than a tick consumes, and the queue would otherwise drift to empty. */
export const HARD_MAX_FRAMES_PER_TICK = 3;

export interface SchedulerHooks {
  /** First thing in every tick (poll gamepads here). */
  beforeTick?(): void;
  /** After a tick that ran frames: draw the picture. */
  onVideo?(): void;
  /** After every tick: work time in ms (emulation + drawing), the number of frames run, and the timestamp of the
   * animation frame that drove it (the gap between two of these is the frame time the player sees). */
  onFrame?(ms: number, ran: number, frameTs: number): void;
  /** The loop (re)started: the time since the last tick was a pause, not a frame. */
  onStart?(): void;
  /** The debugger stopped the frame on a breakpoint. The scheduler has already paused itself. */
  onBreak?(kind: BreakKind, value: number): void;
  /** The core threw or halted. The scheduler has already paused itself. */
  onError?(message: string): void;
  raf?: (cb: (ts?: number) => void) => number;
  caf?: (id: number) => void;
}

export class Scheduler {
  private active = false;
  private resumeOnVisible = false;
  private gameLoaded = false;
  private handle = 0;
  private readonly buf = new Float32Array(8192);
  private readonly loop = (ts?: number): void => {
    if (!this.active) return;
    this.tick(ts);
    if (this.active && this.raf) this.handle = this.raf(this.loop);
  };
  private readonly raf: ((cb: (ts?: number) => void) => number) | undefined;
  private readonly caf: ((id: number) => void) | undefined;

  constructor(private readonly core: Core, private readonly audio: AudioOut, private readonly now: () => number, private readonly hooks: SchedulerHooks = {}) {
    this.raf = hooks.raf ?? globalThis.requestAnimationFrame?.bind(globalThis);
    this.caf = hooks.caf ?? globalThis.cancelAnimationFrame?.bind(globalThis);
  }

  get running(): boolean { return this.active; }

  start(): void {
    if (this.active) return;
    this.gameLoaded = true;
    this.active = true;
    this.hooks.onStart?.();
    if (this.raf) this.handle = this.raf(this.loop);
  }

  pause(): void {
    this.active = false;
    if (this.handle && this.caf) this.caf(this.handle);
    this.handle = 0;
  }

  /** Hidden: stop emulating and silence the sound. Visible: pick up where it was, but only if it was running. */
  onVisibility(hidden: boolean): void {
    if (hidden) {
      this.resumeOnVisible = this.active;
      this.pause();
      void this.audio.suspend().catch(() => {});
    } else {
      // Sound comes back whenever a game is loaded (a first game on Android starts only after a tap, which counts).
      if (this.gameLoaded) this.unlockAudio();
      if (this.resumeOnVisible) { this.resumeOnVisible = false; this.start(); }
    }
  }

  /** Starts the sound; the browser refuses until the player has tapped once (the pacing sink covers it). */
  unlockAudio(): void { void this.audio.resume().catch(() => {}); }

  /** One animation tick. Public so tests (and the loop) drive it. Returns the number of frames run. */
  tick(frameTs?: number): number {
    if (!this.active) return 0;
    this.hooks.beforeTick?.();
    const t0 = this.now();
    const frameSamples = this.audio.sampleRate / REGIONS.ntsc.fps;
    const target = TARGET_FRAMES * frameSamples;
    const limit = this.audio.buffered() < frameSamples ? HARD_MAX_FRAMES_PER_TICK : MAX_FRAMES_PER_TICK;
    let ran = 0;
    try {
      while (ran < limit && this.audio.buffered() < target) {
        this.core.runFrame();
        ran++;
        this.pushAudio();
        const halt = this.core.halted();
        if (halt) { this.fail(halt.message); break; }
        const dbg = this.core.debug;
        if (dbg !== undefined && dbg.hitBreakpoint()) { // a breakpoint stops the game where it stands
          const stop = dbg.lastBreak();
          this.pause();
          if (stop) this.hooks.onBreak?.(stop.kind, stop.value);
          break;
        }
      }
      if (ran > 0) this.hooks.onVideo?.();
    } catch (e) {
      this.fail(`The emulator stopped: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.hooks.onFrame?.(this.now() - t0, ran, frameTs ?? t0);
    return ran;
  }

  private fail(message: string): void {
    this.pause();
    this.hooks.onError?.(message);
  }

  private pushAudio(): void {
    const buf = this.buf;
    for (;;) {
      const n = this.core.drainAudio(buf);
      for (let i = 0; i < n; i++) {
        const v = buf[i] * MASTER_GAIN;
        buf[i] = v > 1 ? 1 : v < -1 ? -1 : v;
      }
      if (n > 0) this.audio.push(buf, n);
      if (n < buf.length) return;
    }
  }
}
