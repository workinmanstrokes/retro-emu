// Bluetooth and USB controllers through the Gamepad API (standard mapping). Polled once per animation tick.
import { gamepadMask } from './input';
import type { InputHub } from './input';

export class GamepadInput {
  constructor(private readonly hub: InputHub, private readonly read: () => ArrayLike<Gamepad | null> = () => navigator.getGamepads?.() ?? []) {}

  poll(): void {
    let mask = 0;
    const pads = this.read();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) mask |= gamepadMask(p);
    }
    this.hub.setPad(mask);
  }
}
