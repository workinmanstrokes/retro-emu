// The Memory tab: a hex dump of one memory space, a page at a time, with a small editor. The grid is built once and
// only the cells whose byte changed are touched, so a 10 Hz refresh stays cheap. Reads go through the debugger's
// side-effect-free spaces, so looking at a register never triggers it.
import { button, h, hexInput } from './dom';
import { hex, parseHex } from './format';
import type { Ctx, View } from './types';

const PER_ROW = 8;
const ROWS = 32;
const PAGE = PER_ROW * ROWS; // 256 bytes
// How big each NES space is. Unknown spaces get the 64 KB default.
const SIZE: Record<string, number> = { cpu: 0x10000, ppu: 0x4000, oam: 0x100, palette: 0x20, 'prg-ram': 0x2000 };

export function createMemoryView(ctx: Ctx): View {
  const spaces = ctx.debug.memorySpaces();
  const space = h('select', { className: 'space' }, ...spaces.map((s) => h('option', { value: s, textContent: s })));
  space.setAttribute('aria-label', 'Memory space');
  const addr = hexInput('Page start', '0000');
  addr.setAttribute('aria-label', 'Page start address');
  let base = 0;
  const size = (): number => SIZE[space.value] ?? 0x10000;
  const setBase = (n: number): void => { base = Math.max(0, Math.min(Math.max(0, size() - 1), n)) & ~(PER_ROW - 1); addr.value = hex(base, 4); view.refresh(); };
  space.addEventListener('change', () => setBase(0));
  const jump = (): void => { const n = parseHex(addr.value); if (n === null) addr.classList.add('bad'); else { addr.classList.remove('bad'); setBase(n); } };
  addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') jump(); });

  // the dump grid, built once
  const addrCells: HTMLElement[] = [], byteCells: HTMLButtonElement[] = [], textCells: HTMLElement[] = [];
  const grid = h('div', { className: 'dump' });
  for (let r = 0; r < ROWS; r++) {
    const row = h('div', { className: 'drow' });
    const a = h('span', { className: 'a' });
    addrCells.push(a);
    row.append(a);
    for (let c = 0; c < PER_ROW; c++) {
      const b = h('button', { type: 'button', className: 'byte', textContent: '00' });
      b.dataset.i = String(r * PER_ROW + c);
      byteCells.push(b);
      row.append(b);
    }
    const t = h('span', { className: 't' });
    textCells.push(t);
    row.append(t);
    grid.append(row);
  }

  // the editor: tap a byte to fill in its address, then type a value
  const wAddr = hexInput('Address'), wVal = hexInput('Value');
  wAddr.setAttribute('aria-label', 'Address to write');
  wVal.setAttribute('aria-label', 'Value to write');
  const write = (): void => {
    const a = parseHex(wAddr.value), v = parseHex(wVal.value);
    if (a === null || v === null || v > 0xff) { (a === null ? wAddr : wVal).classList.add('bad'); ctx.notify({ kind: 'error', text: 'Enter a hex address and a value from 00 to FF.' }); return; }
    wAddr.classList.remove('bad'); wVal.classList.remove('bad');
    ctx.debug.writeMemory(space.value, a, new Uint8Array([v]));
    view.refresh();
  };
  wVal.addEventListener('keydown', (e) => { if (e.key === 'Enter') write(); });
  grid.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('.byte');
    if (!b) return;
    const i = Number(b.dataset.i);
    wAddr.value = hex(base + i, 4);
    wVal.value = b.textContent ?? '';
    wVal.focus();
  });

  const shown = new Uint16Array(PAGE).fill(0xffff); // last text per cell, to skip unchanged ones
  const view: View = {
    el: h('section', { className: 'view mem-view' },
      h('div', { className: 'bar-row' }, space, addr, button('Go', jump)),
      h('div', { className: 'bar-row' }, button('Prev', () => setBase(base - PAGE)), button('Next', () => setBase(base + PAGE))),
      grid,
      h('div', { className: 'bar-row' }, wAddr, wVal, button('Write', write))),
    refresh() {
      const n = Math.min(PAGE, Math.max(0, size() - base));
      const bytes = ctx.debug.readMemory(space.value, base, n);
      for (let i = 0; i < PAGE; i++) {
        const live = i < n;
        const v = live ? bytes[i] : 0x100;
        if (shown[i] !== v) {
          shown[i] = v;
          byteCells[i].textContent = live ? hex(v, 2) : '--';
          byteCells[i].disabled = !live;
        }
      }
      for (let r = 0; r < ROWS; r++) {
        const rowAddr = base + r * PER_ROW;
        const txt = bytes.length > r * PER_ROW ? Array.from(bytes.subarray(r * PER_ROW, (r + 1) * PER_ROW), (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('') : '';
        if (addrCells[r].textContent !== hex(rowAddr, 4)) addrCells[r].textContent = hex(rowAddr, 4);
        if (textCells[r].textContent !== txt) textCells[r].textContent = txt;
      }
    },
  };
  return view;
}
