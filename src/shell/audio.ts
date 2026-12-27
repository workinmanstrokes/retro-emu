// Sound output. The Scheduler talks to `AudioOut` only; `createAudio` builds the real one on an AudioContext.
import { BufferPool, PooledSender } from './audio-pool';
import { AudioRing } from './audio-ring';

export interface AudioOut {
  readonly sampleRate: number;
  push(samples: Float32Array, n: number): void;
  buffered(): number; // samples queued
  underruns(): number;
  resume(): Promise<void>;
  suspend(): Promise<void>;
}

/** Stands in for the sound card while the AudioContext is not running (before the first tap, while hidden):
 * it "plays" at the sample rate by the wall clock, so the game keeps its pace without sound. */
export class ClockedSink implements AudioOut {
  private level = 0;
  private last: number;
  constructor(readonly sampleRate: number, private readonly now: () => number) { this.last = now(); }

  private drain(): void {
    const t = this.now();
    this.level = Math.max(0, this.level - ((t - this.last) * this.sampleRate) / 1000);
    this.last = t;
  }
  push(_samples: Float32Array, n: number): void { this.drain(); this.level += n; }
  buffered(): number { this.drain(); return this.level; }
  underruns(): number { return 0; }
  reset(): void { this.level = 0; this.last = this.now(); }
  async resume(): Promise<void> { this.reset(); }
  async suspend(): Promise<void> { this.reset(); }
}

export type AudioMode = 'shared' | 'message' | 'silent';
export interface AudioHandle extends AudioOut {
  readonly mode: AudioMode;
  /** The AudioContext state, or 'none' when sound is unavailable. */
  state(): string;
  /** Samples the message path had to drop because every transfer buffer was in flight (0 on other paths). */
  droppedSamples(): number;
  onStateChange(cb: () => void): void;
}

/** Real output through an AudioWorklet. Falls back to a silent clocked sink where the browser lacks one. */
export async function createAudio(now: () => number, opts: { forceMessage?: boolean } = {}): Promise<AudioHandle> {
  const Ctx: typeof AudioContext | undefined = globalThis.AudioContext ?? (globalThis as any).webkitAudioContext;
  if (!Ctx || typeof AudioWorkletNode === 'undefined') return silent(48000, now);
  try {
    const ctx = new Ctx({ latencyHint: 'interactive' });
    if (!ctx.audioWorklet) throw new Error('no AudioWorklet');
    const { default: url } = await import('./audio-worklet.ts?worker&url');
    await ctx.audioWorklet.addModule(url);
    const shared = !opts.forceMessage && typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;
    const ring = shared ? AudioRing.create(true) : null;
    const node = new AudioWorkletNode(ctx, 'retro-ring', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: ring ? { header: ring.header, data: ring.data } : {},
    });
    node.connect(ctx.destination);
    return new WorkletAudio(ctx, node, ring, now);
  } catch {
    return silent(48000, now);
  }
}

function silent(rate: number, now: () => number): AudioHandle {
  const sink = new ClockedSink(rate, now);
  return Object.assign(sink, { mode: 'silent' as const, state: () => 'none', droppedSamples: () => 0, onStateChange: () => {} });
}

const POOL_BUFFERS = 12; // chunks in flight to the worklet
const POOL_SAMPLES = 2048; // samples per chunk (a frame is about 800-1600)

class WorkletAudio implements AudioHandle {
  readonly mode: AudioMode;
  readonly sampleRate: number;
  private readonly idle: ClockedSink;
  // message mode: the worklet's last report, and what we have sent since
  private avail = 0;
  private reported = 0;
  private reportedAt = 0;
  private sentSince = 0;
  private readonly sender: PooledSender;

  constructor(private readonly ctx: AudioContext, private readonly node: AudioWorkletNode, private readonly ring: AudioRing | null, now: () => number) {
    this.mode = ring ? 'shared' : 'message';
    this.sampleRate = ctx.sampleRate;
    this.idle = new ClockedSink(ctx.sampleRate, now);
    this.sender = new PooledSender(new BufferPool(POOL_BUFFERS, POOL_SAMPLES), (buf, n) => node.port.postMessage({ t: 'push', samples: buf, n }, [buf.buffer]));
    node.port.onmessage = (e: MessageEvent): void => {
      if (e.data.t === 'return') { this.sender.giveBack(e.data.samples); return; }
      if (e.data.t !== 'stat') return;
      this.avail = e.data.avail;
      this.reported = e.data.underruns;
      this.reportedAt = ctx.currentTime;
      this.sentSince = 0;
    };
  }

  state(): string { return this.ctx.state; }
  droppedSamples(): number { return this.sender.dropped; }
  onStateChange(cb: () => void): void { this.ctx.addEventListener('statechange', cb); }
  private live(): boolean { return this.ctx.state === 'running'; }

  push(samples: Float32Array, n: number): void {
    if (!this.live()) { this.idle.push(samples, n); return; }
    if (this.ring) { this.ring.write(samples, n); return; }
    const dropped = this.sender.dropped;
    this.sender.send(samples, n); // copies into a pooled, transferable buffer; drops if the pool is dry
    this.sentSince += n - (this.sender.dropped - dropped);
  }

  buffered(): number {
    if (!this.live()) return this.idle.buffered();
    if (this.ring) return this.ring.available();
    const played = (this.ctx.currentTime - this.reportedAt) * this.sampleRate;
    return Math.max(0, this.avail + this.sentSince - played);
  }

  underruns(): number { return this.ring ? this.ring.underruns() : this.reported; }

  async resume(): Promise<void> {
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.avail = this.sentSince = 0; // the old report is about a different stretch of time
    this.reportedAt = this.ctx.currentTime;
  }

  async suspend(): Promise<void> {
    this.idle.reset();
    if (this.ctx.state === 'running') await this.ctx.suspend();
    if (this.ring) this.ring.clear();
    else { this.node.port.postMessage({ t: 'clear' }); this.avail = this.sentSince = 0; }
  }
}
