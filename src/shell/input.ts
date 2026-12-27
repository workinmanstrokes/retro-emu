// Turns keyboards, gamepads and touches into the NES button mask. The mapping functions are pure.
import { Button } from '../nes/controller';

const KEYS: Record<string, number> = {
  ArrowUp: Button.Up, ArrowDown: Button.Down, ArrowLeft: Button.Left, ArrowRight: Button.Right,
  KeyW: Button.Up, KeyS: Button.Down, KeyA: Button.Left, KeyD: Button.Right,
  KeyZ: Button.B, KeyX: Button.A, KeyJ: Button.B, KeyK: Button.A,
  Enter: Button.Start, ShiftLeft: Button.Select, ShiftRight: Button.Select, Backspace: Button.Select,
};

export function keyboardBit(code: string): number { return KEYS[code] ?? 0; }

/** The W3C "standard" gamepad layout. src: https://www.w3.org/TR/gamepad/#remapping */
const PAD_BUTTONS: [number, number][] = [
  [0, Button.B], [2, Button.B], [1, Button.A], [3, Button.A], // bottom/left = B, right/top = A
  [8, Button.Select], [9, Button.Start],
  [12, Button.Up], [13, Button.Down], [14, Button.Left], [15, Button.Right],
];
const STICK_DEAD = 0.5;

export interface PadLike { buttons: ArrayLike<{ pressed: boolean }>; axes: ArrayLike<number> }

export function gamepadMask(pad: PadLike): number {
  let m = 0;
  for (const [i, bit] of PAD_BUTTONS) if (pad.buttons[i]?.pressed) m |= bit;
  const x = pad.axes[0] ?? 0, y = pad.axes[1] ?? 0;
  if (x > STICK_DEAD) m |= Button.Right; else if (x < -STICK_DEAD) m |= Button.Left;
  if (y > STICK_DEAD) m |= Button.Down; else if (y < -STICK_DEAD) m |= Button.Up;
  return m;
}

/** Direction bits for a finger at (dx, dy) from the D-pad centre; `radius` is the pad's radius. */
export function dpadMask(dx: number, dy: number, radius: number): number {
  const dead = radius * 0.3;
  let m = 0;
  if (dx > dead) m |= Button.Right; else if (dx < -dead) m |= Button.Left;
  if (dy > dead) m |= Button.Down; else if (dy < -dead) m |= Button.Up;
  return m;
}

/** A real pad cannot press opposite directions together; some games break if they see it. */
export function sanitize(m: number): number {
  if ((m & (Button.Left | Button.Right)) === (Button.Left | Button.Right)) m &= ~(Button.Left | Button.Right);
  if ((m & (Button.Up | Button.Down)) === (Button.Up | Button.Down)) m &= ~(Button.Up | Button.Down);
  return m;
}

/** A latched press is let go after this long even if no frame ran (no game loaded, or paused). */
const LATCH_MAX_MS = 50;

/** Collects every source and hands the combined mask to `apply` whenever it changes. */
export class InputHub {
  private keys = 0;
  private pad = 0;
  private touch = 0;
  private last = -1;
  private latched = 0; // buttons pressed since the last frame: kept down until a frame has read them
  private live = 0; // the mask as it stands right now, before latching
  constructor(private readonly apply: (mask: number) => void) {}

  key(code: string, down: boolean): boolean {
    const bit = keyboardBit(code);
    if (!bit) return false;
    this.keys = down ? this.keys | bit : this.keys & ~bit;
    this.push();
    return true;
  }
  setPad(mask: number): void { this.pad = mask; this.push(); }
  setTouch(mask: number): void { this.touch = mask; this.push(); }
  releaseAll(): void { this.keys = this.pad = this.touch = this.latched = 0; this.push(); }

  /** Call after each emulated frame. A tap shorter than one frame would otherwise be released before any frame
   * reads it (the game never sees the press); the press is held until a frame has run. */
  frameDone(): void {
    if (this.latched === 0) return;
    this.latched = 0;
    this.push();
  }

  private push(): void {
    const now = sanitize(this.keys | this.pad | this.touch);
    const fresh = now & ~this.live; // newly pressed
    if (fresh !== 0 && this.latched === 0) setTimeout(() => this.frameDone(), LATCH_MAX_MS);
    this.latched |= fresh;
    this.live = now;
    const m = sanitize(now | this.latched);
    if (m !== this.last) { this.last = m; this.apply(m); }
  }
}
