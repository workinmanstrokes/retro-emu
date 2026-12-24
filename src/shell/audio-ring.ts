// A single-producer, single-consumer ring of mono samples. The producer is the emulator (main thread), the
// consumer is the AudioWorklet. Over a SharedArrayBuffer both sides see the same counters; otherwise the
// worklet owns the whole ring and the main thread feeds it by message.
// Header layout (Int32): [0] samples read, [1] samples written (both free-running, wrap at 2^32),
// [2] underruns, [3] state: 0 idle (nothing played yet, or just cleared), 1 playing, 2 starving.

const READ = 0, WRITE = 1, UNDERRUNS = 2, STATE = 3;
const IDLE = 0, PLAYING = 1, STARVING = 2;

export class AudioRing {
  private readonly mask: number;

  private constructor(readonly header: Int32Array, readonly data: Float32Array) {
    this.mask = data.length - 1;
  }

  /** `capacity` must be a power of two. */
  static create(shared: boolean, capacity = 16384): AudioRing {
    const make = (bytes: number): ArrayBufferLike => (shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes));
    return new AudioRing(new Int32Array(make(16)), new Float32Array(make(capacity * 4)));
  }

  /** Wraps buffers created elsewhere (the other thread's view of a shared ring). */
  static over(header: Int32Array, data: Float32Array): AudioRing {
    return new AudioRing(header, data);
  }

  available(): number {
    return (Atomics.load(this.header, WRITE) - Atomics.load(this.header, READ)) | 0;
  }

  /** Total real samples the consumer has taken (silence it invented is not counted). */
  consumed(): number { return Atomics.load(this.header, READ) >>> 0; }
  underruns(): number { return Atomics.load(this.header, UNDERRUNS); }

  /** Copies up to `n` samples in; what does not fit is dropped (never overwrites unplayed audio). */
  write(src: Float32Array, n: number): number {
    const h = this.header;
    const w = Atomics.load(h, WRITE);
    const free = this.data.length - ((w - Atomics.load(h, READ)) | 0);
    const k = Math.min(n, free);
    for (let i = 0; i < k; i++) this.data[(w + i) & this.mask] = src[i];
    Atomics.store(h, WRITE, (w + k) | 0);
    if (k > 0) Atomics.compareExchange(h, STATE, IDLE, PLAYING);
    return k;
  }

  /** Fills dst[0..n): real samples first, then silence. Returns the number of real samples. */
  read(dst: Float32Array, n: number): number {
    const h = this.header;
    const r = Atomics.load(h, READ);
    const k = Math.min(n, (Atomics.load(h, WRITE) - r) | 0);
    for (let i = 0; i < k; i++) dst[i] = this.data[(r + i) & this.mask];
    for (let i = k; i < n; i++) dst[i] = 0;
    Atomics.store(h, READ, (r + k) | 0);
    if (k < n) {
      if (Atomics.compareExchange(h, STATE, PLAYING, STARVING) === PLAYING) Atomics.add(h, UNDERRUNS, 1);
    } else if (n > 0) {
      Atomics.compareExchange(h, STATE, STARVING, PLAYING);
    }
    return k;
  }

  /** Drops queued audio. Only call while the consumer is not running (the context is suspended). */
  clear(): void {
    Atomics.store(this.header, READ, Atomics.load(this.header, WRITE));
    Atomics.store(this.header, STATE, IDLE);
  }

  setCountersForTest(v: number): void {
    Atomics.store(this.header, READ, v | 0);
    Atomics.store(this.header, WRITE, v | 0);
  }
}
