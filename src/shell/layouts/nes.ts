// The NES touch pad: a D-pad on the left, B and A on the right, Select and Start between. Sizes are the
// minimum touch target in CSS px; styles.css lays them out and may make them bigger.
import { Button } from '../../nes/controller';

export interface PadButton { id: string; label: string; bit: number; minSize: number }

export const NES_LAYOUT = {
  /** Diameter of the D-pad's touch area. */
  dpad: { size: 132 },
  buttons: [
    { id: 'b', label: 'B', bit: Button.B, minSize: 56 },
    { id: 'a', label: 'A', bit: Button.A, minSize: 56 },
    { id: 'select', label: 'Select', bit: Button.Select, minSize: 48 },
    { id: 'start', label: 'Start', bit: Button.Start, minSize: 48 },
  ] as PadButton[],
};
