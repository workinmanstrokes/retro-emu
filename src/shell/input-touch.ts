// The on-screen pad. One pointer per finger: the D-pad reads the finger's offset from its centre (so it
// slides between directions and takes diagonals), the other buttons are held while a finger is on them.
import type { InputHub } from './input';
import { dpadMask } from './input';
import { NES_LAYOUT } from './layouts/nes';

const buzz = (): void => { navigator.vibrate?.(10); };

export function mountTouchPad(host: HTMLElement, hub: InputHub): void {
  const layout = NES_LAYOUT;
  let dpad = 0;
  let buttons = 0;
  const publish = (): void => hub.setTouch(dpad | buttons);

  // D-pad
  const pad = document.createElement('div');
  pad.className = 'dpad';
  pad.dataset.control = 'dpad';
  pad.style.setProperty('--dpad-size', `${layout.dpad.size}px`);
  for (const dir of ['up', 'down', 'left', 'right']) {
    const arm = document.createElement('i');
    arm.className = `arm ${dir}`;
    pad.append(arm);
  }
  let rect: DOMRect | null = null;
  const aim = (e: PointerEvent): void => {
    if (!rect) return;
    const was = dpad;
    dpad = dpadMask(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2), rect.width / 2);
    pad.dataset.dir = String(dpad);
    if (dpad !== was) { if (dpad && !was) buzz(); publish(); }
  };
  pad.addEventListener('pointerdown', (e) => { e.preventDefault(); pad.setPointerCapture(e.pointerId); rect = pad.getBoundingClientRect(); aim(e); });
  pad.addEventListener('pointermove', (e) => { if (pad.hasPointerCapture(e.pointerId)) aim(e); });
  const release = (): void => { dpad = 0; pad.dataset.dir = '0'; publish(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) pad.addEventListener(ev, release);

  // B, A, Select, Start
  const group = document.createElement('div');
  group.className = 'buttons';
  for (const b of layout.buttons) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `pad-btn ${b.id}`;
    el.dataset.control = b.id;
    el.textContent = b.label;
    el.style.setProperty('--min', `${b.minSize}px`);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('down'); buttons |= b.bit; buzz(); publish(); });
    const up = (): void => { el.classList.remove('down'); buttons &= ~b.bit; publish(); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(ev, up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    group.append(el);
  }
  host.append(pad, group);
}
