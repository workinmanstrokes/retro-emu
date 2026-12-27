// How much sound is queued on the postMessage audio path, worked out exactly. The main thread knows the total
// samples it has sent; the worklet reports the total it has received, how many it holds, and when (audio time).
// What is queued = held at that moment + sent but not yet received at that moment - played since. Because the
// in-flight part is a difference of two running totals, a chunk sent after the worklet measured is never lost,
// however late the report arrives.
export class FillEstimator {
  private sentTotal = 0;
  private received = 0;
  private held = 0;
  private at = 0;

  /** `n` samples were posted to the worklet. */
  sent(n: number): void { this.sentTotal += n; }

  /** A worklet report: samples received so far, samples held in its ring, and the audio time it was taken. */
  report(received: number, held: number, at: number): void { this.received = received; this.held = held; this.at = at; }

  /** The worklet emptied its ring at audio time `at`: what it held is gone (chunks still in flight are not). */
  cleared(at: number): void { this.held = 0; this.at = at; }

  fill(audioTime: number, sampleRate: number): number {
    const inFlight = this.sentTotal - this.received;
    return Math.max(0, this.held + inFlight - (audioTime - this.at) * sampleRate);
  }
}
