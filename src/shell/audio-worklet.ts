// Runs on the audio thread. Pulls mono samples out of an AudioRing and plays them on every output channel.
// With a SharedArrayBuffer the main thread writes the ring directly; without one it posts chunks that this
// side writes, and reports the fill level back so the scheduler can pace itself.
import { AudioRing } from './audio-ring';

// The audio worklet globals are not in TypeScript's DOM library.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare const currentTime: number; // audio-thread clock, seconds
declare function registerProcessor(name: string, ctor: new (options: any) => AudioWorkletProcessor): void;

const REPORT_EVERY = 4; // render quanta (128 frames each) between fill-level reports

class RingProcessor extends AudioWorkletProcessor {
  private readonly ring: AudioRing;
  private readonly shared: boolean;
  private quanta = 0;
  private received = 0; // running total of samples posted to this side, for the main thread's fill estimate

  constructor(options: { processorOptions: { header?: Int32Array; data?: Float32Array } }) {
    super();
    const { header, data } = options.processorOptions;
    this.shared = !!(header && data);
    this.ring = header && data ? AudioRing.over(header, data) : AudioRing.create(false);
    this.port.onmessage = (e: MessageEvent): void => {
      const m = e.data;
      if (m.t === 'push') {
        this.received += m.n;
        this.ring.write(m.samples, m.n);
        this.port.postMessage({ t: 'return', samples: m.samples }, [m.samples.buffer]); // hand the buffer back for reuse
      }
      else if (m.t === 'clear') this.ring.clear();
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const channels = outputs[0];
    const first = channels[0];
    this.ring.read(first, first.length);
    for (let c = 1; c < channels.length; c++) channels[c].set(first);
    if (!this.shared && ++this.quanta % REPORT_EVERY === 0) {
      this.port.postMessage({ t: 'stat', received: this.received, avail: this.ring.available(), at: currentTime, underruns: this.ring.underruns() });
    }
    return true;
  }
}

registerProcessor('retro-ring', RingProcessor);
