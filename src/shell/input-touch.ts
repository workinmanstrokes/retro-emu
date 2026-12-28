// The on-screen pad. One pointer per finger: the D-pad reads the finger's offset from its centre (so it
// slides between directions and takes diagonals), the other buttons are held while a finger is on them.
import type { InputHub } from './input';
import { dpadMask } from './input';
import { NES_LAYOUT } from './layouts/nes';

export function mountTouchPad(host: HTMLElement, hub: InputHub, haptics: () => boolean = () => true): void {

  const buzz = (): void => { if (haptics()) navigator.vibrate?.(10); };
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
  let dpadPointer: number | null = null; // only the first finger on the D-pad steers it
  const aim = (e: PointerEvent): void => {
    if (!rect) return;
    const was = dpad;
    dpad = dpadMask(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2), rect.width / 2);
    pad.dataset.dir = String(dpad);
    if (dpad !== was) { if (dpad && !was) buzz(); publish(); }
  };
  pad.addEventListener('pointerdown', (e) => { e.preventDefault(); if (dpadPointer !== null) return; dpadPointer = e.pointerId; pad.setPointerCapture(e.pointerId); rect = pad.getBoundingClientRect(); aim(e); });
  pad.addEventListener('pointermove', (e) => { if (e.pointerId === dpadPointer) aim(e); });
  const release = (e: PointerEvent): void => { if (e.pointerId !== dpadPointer) return; dpadPointer = null; dpad = 0; pad.dataset.dir = '0'; publish(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) pad.addEventListener(ev, release);
  pad.addEventListener('contextmenu', (e) => e.preventDefault());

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
    const fingers = new Set<number>();
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); if (!fingers.size) buzz(); fingers.add(e.pointerId); el.classList.add('down'); buttons |= b.bit; publish(); });
    const up = (e: PointerEvent): void => { fingers.delete(e.pointerId); if (fingers.size) return; el.classList.remove('down'); buttons &= ~b.bit; publish(); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(ev, up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    group.append(el);
  }
  host.append(pad, group);
}
