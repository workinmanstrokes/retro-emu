// The two standard pads. One write to $4016 strobes both; reads shift one button per read.
// src: docs/hardware/nes/controllers.md §1-2, https://www.nesdev.org/wiki/Standard_controller

/** Button bits, first-read first. */
export const Button = { A: 0x01, B: 0x02, Select: 0x04, Start: 0x08, Up: 0x10, Down: 0x20, Left: 0x40, Right: 0x80 } as const;

export class Controllers {
  private buttons = [0, 0];
  private shift = [0, 0];
  private strobe = false;

  setButtons(port: 0 | 1, mask: number): void {
    this.buttons[port] = mask & 0xff;
  }

  /** $4016 write: only bit 0 matters. While high the register keeps reloading;
   * the snapshot freezes when it goes low. */
  write(v: number): void {
    const next = (v & 1) !== 0;
    if (next || this.strobe) {
      this.shift[0] = this.buttons[0];
      this.shift[1] = this.buttons[1];
    }
    this.strobe = next;
  }

  /** Returns bit 0 only; the bus supplies the open-bus upper bits. After 8 reads
   * the register has filled with 1s. */
  read(port: 0 | 1): number {
    if (this.strobe) return this.buttons[port] & 1;
    const bit = this.shift[port] & 1;
    this.shift[port] = (this.shift[port] >> 1) | 0x80;
    return bit;
  }

  serialize(): Uint8Array {
    return Uint8Array.of(this.buttons[0], this.buttons[1], this.shift[0], this.shift[1], +this.strobe);
  }

  deserialize(d: Uint8Array): void {
    if (d.length !== 5) throw new Error(`Controller state must be 5 bytes, got ${d.length}`);
    this.buttons = [d[0], d[1]];
    this.shift = [d[2], d[3]];
    this.strobe = d[4] !== 0;
  }
}
