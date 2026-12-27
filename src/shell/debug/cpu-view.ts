// The CPU tab: registers, flags, cycle count, and the breakpoint editor.
import type { BreakKind } from '../../core/core';
import { button, h, hexInput } from './dom';
import { hex, parseBreakpoint } from './format';
import type { Ctx, View } from './types';

const KINDS: BreakKind[] = ['exec', 'read', 'write', 'scanline'];
const HINT: Record<BreakKind, string> = { exec: 'Address, e.g. C5F5', read: 'Address read', write: 'Address written', scanline: 'Line, e.g. 241' };
const label = (kind: BreakKind, value: number): string => (kind === 'scanline' ? `line ${value}` : `${kind} $${hex(value, 4)}`);

export function createCpuView(ctx: Ctx): View {
  const status = h('p', { className: 'note' });
  const cpus = h('div', { className: 'cpus' });
  const cells = new Map<string, HTMLElement>(); // "cpu/reg" -> value element, so a refresh only sets text
  const flagsOf = new Map<string, HTMLElement>();
  const cyclesOf = new Map<string, HTMLElement>();

  const kind = h('select', { className: 'kind' }, ...KINDS.map((k) => h('option', { value: k, textContent: k })));
  kind.setAttribute('aria-label', 'Breakpoint type');
  const value = hexInput(HINT.exec);
  value.setAttribute('aria-label', 'Breakpoint address or line');
  kind.addEventListener('change', () => { value.placeholder = HINT[kind.value as BreakKind]; });
  const list = h('ul', { className: 'bps' });
  const add = (): void => {
    const bp = parseBreakpoint(kind.value as BreakKind, value.value);
    if (!bp) { value.classList.add('bad'); ctx.notify({ kind: 'error', text: kind.value === 'scanline' ? 'Enter a line number.' : 'Enter a hex address, like C5F5.' }); return; }
    value.classList.remove('bad');
    ctx.bps.add(bp);
    value.value = '';
  };
  value.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });

  const drawList = (): void => {
    list.replaceChildren(...(ctx.bps.all().length
      ? ctx.bps.all().map((b) => h('li', {}, h('span', { textContent: label(b.kind, b.value) }), button('Remove', () => ctx.bps.remove(b.kind, b.value), 'small')))
      : [h('li', { className: 'empty', textContent: 'No breakpoints. Tap a line in the Code tab to add one.' })]));
  };
  ctx.bps.subscribe(drawList);
  drawList();

  const el = h('section', { className: 'view cpu-view' }, status, cpus,
    h('h3', { textContent: 'Breakpoints' }),
    h('div', { className: 'bp-form' }, kind, value, button('Add', add)), list);

  const build = (name: string, regs: string[]): void => {
    const grid = h('div', { className: 'regs' });
    for (const r of regs) {
      const v = h('b', { textContent: '' });
      cells.set(`${name}/${r}`, v);
      grid.append(h('div', {}, h('span', { textContent: r }), v));
    }
    const flags = h('code', { className: 'flags', textContent: '' }), cycles = h('span', { textContent: '' });
    flagsOf.set(name, flags); cyclesOf.set(name, cycles);
    cpus.append(h('div', { className: 'cpu' }, h('h3', { textContent: name }), grid, h('p', {}, 'Flags ', flags, ' · cycles ', cycles)));
  };

  return {
    el,
    refresh() {
      status.textContent = ctx.note();
      status.hidden = status.textContent === '';
      for (const c of ctx.debug.cpus()) {
        if (!flagsOf.has(c.name)) build(c.name, Object.keys(c.regs));
        for (const [r, n] of Object.entries(c.regs)) cells.get(`${c.name}/${r}`)!.textContent = '$' + hex(n, /PC|ADDR/i.test(r) ? 4 : 2);
        flagsOf.get(c.name)!.textContent = c.flags;
        cyclesOf.get(c.name)!.textContent = String(c.cycles);
      }
    },
  };
}
