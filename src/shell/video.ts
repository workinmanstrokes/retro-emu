// The picture: a canvas the size of the core's frame, drawn in place from the core's pixel buffer (no copy),
// then scaled by CSS with nearest-neighbour filtering.
import type { Frame } from '../core/core';

export class Video {
  private readonly ctx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  private source: Uint32Array | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser cannot draw to a canvas.');
    this.ctx = ctx;
  }

  draw(frame: Frame): void {
    if (this.source !== frame.pixels || !this.image) {
      // ABGR in a Uint32Array is R, G, B, A in memory on little-endian machines: exactly ImageData's order.
      this.canvas.width = frame.width;
      this.canvas.height = frame.height;
      this.source = frame.pixels;
      this.image = new ImageData(new Uint8ClampedArray(frame.pixels.buffer as ArrayBuffer, frame.pixels.byteOffset, frame.pixels.byteLength), frame.width, frame.height);
    }
    this.ctx.putImageData(this.image, 0, 0);
  }

  clear(): void { this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height); }
}
