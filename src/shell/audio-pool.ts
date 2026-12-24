// The postMessage audio path moves samples to the worklet in transferable buffers. Transferring hands a buffer
// away (it is detached here), so a fixed pool is allocated once and the worklet posts each buffer back after
// copying it into its ring. If the pool runs dry the samples are dropped: allocating per frame is not allowed.

export class BufferPool {
  private readonly stack: Float32Array[];
  private top: number;

  constructor(private readonly count: number, private readonly size: number) {
    this.stack = Array.from({ length: count }, () => new Float32Array(size));
    this.top = count;
  }

  free(): number { return this.top; }

  acquire(): Float32Array | null {
    return this.top > 0 ? this.stack[--this.top] : null;
  }

  /** Takes a buffer back. Detached, wrongly sized, duplicate or surplus buffers are ignored. */
  release(buf: Float32Array): void {
    if (buf.length !== this.size || this.top >= this.count) return;
    for (let i = 0; i < this.top; i++) if (this.stack[i] === buf) return;
    this.stack[this.top++] = buf;
  }
}

/** Copies samples into pooled buffers (splitting long pushes) and hands each to `post`, which must transfer it. */
export class PooledSender {
  dropped = 0;

  constructor(private readonly pool: BufferPool, private readonly post: (buf: Float32Array, n: number) => void) {}

  send(samples: Float32Array, n: number): void {
    let at = 0;
    while (at < n) {
      const buf = this.pool.acquire();
      if (!buf) { this.dropped += n - at; return; }
      const k = Math.min(n - at, buf.length);
      buf.set(samples.subarray(at, at + k));
      this.post(buf, k);
      at += k;
    }
  }

  giveBack(buf: Float32Array): void { this.pool.release(buf); }
}
