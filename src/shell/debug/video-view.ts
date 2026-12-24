// The Video tab: one of the debugger's picture views at a time (pattern tables, nametables, sprites, palette).
// Only the view on show is built, since each costs real work.
import { Video } from '../video';
import { button, h } from './dom';
import type { Ctx, View } from './types';

export function createVideoView(ctx: Ctx): View {
  const names = Object.keys(ctx.debug.video()); // getters: reading the keys draws nothing
  let current = names[0];
  const canvas = h('canvas', { className: 'picture' });
  canvas.setAttribute('role', 'img');
  const screen = new Video(canvas); // the shell's own drawing code: ABGR pixels straight to the canvas
  const tabs = h('div', { className: 'bar-row seg' });
  const buttons = names.map((n) => button(n, () => { current = n; view.refresh(); }, 'toggle'));
  tabs.append(...buttons);
  const info = h('p', { className: 'facts' });

  const view: View = {
    el: h('section', { className: 'view video-view' }, tabs, canvas, info),
    refresh() {
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(names[i] === current)));
      const f = ctx.debug.video()[current];
      if (!f) return;
      screen.draw(f);
      canvas.setAttribute('aria-label', `${current} view, ${f.width} by ${f.height} pixels`);
      info.textContent = `${current}: ${f.width} x ${f.height}`;
    },
  };
  return view;
}
