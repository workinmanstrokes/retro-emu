// The Code tab: the instructions from the program counter (or any address), a tap on a line toggles a breakpoint on it,
// and the optional instruction trace.
import { button, h, hexInput } from './dom';
import { hex, parseHex } from './format';
import type { Ctx, View } from './types';

const ROWS = 22;
const TRACE_SHOWN = 30;

export function createDisasmView(ctx: Ctx): View {
  const where = hexInput('Address (PC)');
  where.setAttribute('aria-label', 'Show code from address');
  let follow = true;
  let from = 0;
  const followBtn = button('Follow PC', () => { follow = true; where.value = ''; view.refresh(); }, 'toggle');
  const go = (): void => {
    const a = parseHex(where.value);
    if (a === null || a > 0xffff) { where.classList.add('bad'); return; }
    where.classList.remove('bad');
    follow = false; from = a;
    view.refresh();
  };
  where.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const traceBtn = button('Trace', () => { ctx.debug.trace(!ctx.debug.tracing()); view.refresh(); }, 'toggle');
  const code = h('div', { className: 'code', role: 'list' });
  const trace = h('pre', { className: 'trace', hidden: true });
  code.addEventListener('click', (e) => {
    const row = (e.target as Element).closest<HTMLElement>('[data-addr]');
    if (row) { ctx.bps.toggle('exec', Number(row.dataset.addr)); view.refresh(); }
  });
  ctx.bps.subscribe(() => { if (!view.el.hidden) view.refresh(); });

  const view: View = {
    el: h('section', { className: 'view code-view' }, h('div', { className: 'bar-row' }, where, button('Go', go), followBtn, traceBtn), code, trace),
    refresh() {
      const cpu = ctx.debug.cpus()[0];
      if (!cpu) return;
      const pc = cpu.regs.PC;
      followBtn.setAttribute('aria-pressed', String(follow));
      traceBtn.setAttribute('aria-pressed', String(ctx.debug.tracing()));
      const rows = ctx.debug.disassemble(cpu.name === '6502' ? 'cpu' : cpu.name, follow ? pc : from, ROWS);
      code.replaceChildren(...rows.map((r) => {
        const mark = ctx.bps.has('exec', r.addr) ? '●' : r.addr === pc ? '▶' : ' ';
        const row = h('button', { type: 'button', className: 'line' + (r.addr === pc ? ' pc' : '') + (r.unofficial ? ' unofficial' : '') },
          h('span', { className: 'mark', textContent: mark }),
          h('span', { className: 'a', textContent: hex(r.addr, 4) }),
          h('span', { className: 'b', textContent: r.bytes.map((b) => hex(b, 2)).join(' ') }),
          h('span', { className: 't', textContent: (r.unofficial ? '*' : '') + r.text }));
        row.dataset.addr = String(r.addr);
        row.setAttribute('aria-label', `${hex(r.addr, 4)} ${r.text}${ctx.bps.has('exec', r.addr) ? ', breakpoint set' : ''}`);
        return row;
      }));
      const on = ctx.debug.tracing();
      trace.hidden = !on;
      if (on) { trace.textContent = ctx.debug.traceLines().slice(-TRACE_SHOWN).join('\n') || 'Tracing: run or step the game to fill this in.'; }
    },
  };
  return view;
}
