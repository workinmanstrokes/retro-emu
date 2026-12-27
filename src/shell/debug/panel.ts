// The debug panel: a full-screen sheet with tabs on a phone, docked to the right of the picture on a wide screen
// (CSS decides, debug.css). While open it redraws the tab on show 10 times a second; closed, it owns no timer, no
// breakpoint and no trace, so the emulator runs its plain loop.
// Opening it does not pause the game: Pause, Step and Frame are in the header, and a breakpoint pauses on its own.
import type { BreakKind, Debug } from '../../core/core';
import type { Notice } from '../session';
import { Breakpoints } from './breakpoints';
import { createAudioView } from './audio-view';
import { createCpuView } from './cpu-view';
import { createDisasmView } from './disasm-view';
import { button, h } from './dom';
import { hex } from './format';
import { createMemoryView } from './memory-view';
import type { Ctx, View } from './types';
import { createVideoView } from './video-view';
import './debug.css';

export const REFRESH_MS = 100; // 10 Hz

export interface PanelDeps {
  debug: Debug;
  pace: { readonly running: boolean; start(): void; pause(): void };
  notify(n: Notice): void;
  /** Draws the core's current frame (after a step the picture moves though no tick ran). */
  redraw(): void;
}

export interface DebugPanel {
  readonly el: HTMLElement;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  /** True while the 10 Hz refresh timer exists: only while the panel is open. */
  isRefreshing(): boolean;
  /** The scheduler stopped on a breakpoint. */
  onBreak(kind: BreakKind, value: number): void;
}

const TABS = ['CPU', 'Code', 'Memory', 'Video', 'Sound'] as const;

export function createDebugPanel(deps: PanelDeps): DebugPanel {
  const { debug, pace } = deps;
  const bps = new Breakpoints(debug);
  let note = '';
  const ctx: Ctx = { debug, bps, notify: deps.notify, note: () => note };
  const views: View[] = [createCpuView(ctx), createDisasmView(ctx), createMemoryView(ctx), createVideoView(ctx), createAudioView(ctx)];

  let timer = 0;
  let current = 0;
  let pausedByPanel = false; // the panel (not the player's own pause) stopped the game, so closing resumes it

  const pauseBtn = button('Pause', () => {
    if (pace.running) { pace.pause(); pausedByPanel = true; } else { pace.start(); pausedByPanel = false; note = ''; }
    refresh();
  }, 'run');
  const stepBtn = button('Step', () => stepWith(() => debug.step()), 'run');
  const frameBtn = button('Frame', () => stepWith(() => debug.stepFrame()), 'run');
  const closeBtn = button('Close', () => api.close(), 'run close');
  const stepWith = (run: () => void): void => {
    if (pace.running) { pace.pause(); pausedByPanel = true; }
    run();
    const hit = debug.lastBreak();
    note = hit ? `Stopped at ${describe(hit.kind, hit.value)}` : '';
    deps.redraw();
    refresh();
  };

  const tabs = h('div', { className: 'tabs', role: 'tablist' });
  const tabButtons = TABS.map((name, i) => {
    const b = h('button', { type: 'button', role: 'tab', textContent: name, id: `debug-tab-${i}` });
    b.setAttribute('aria-controls', `debug-view-${i}`);
    b.addEventListener('click', () => select(i));
    return b;
  });
  tabs.append(...tabButtons);
  const body = h('div', { className: 'body' });
  views.forEach((v, i) => { v.el.id = `debug-view-${i}`; v.el.setAttribute('role', 'tabpanel'); v.el.setAttribute('aria-labelledby', `debug-tab-${i}`); body.append(v.el); });

  const el = h('aside', { id: 'debug', hidden: true, tabIndex: -1 },
    h('header', {}, h('h2', { textContent: 'Debug' }), h('div', { className: 'runbar' }, pauseBtn, stepBtn, frameBtn, closeBtn)),
    tabs, body);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Debug panel');
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.close(); });

  function select(i: number): void {
    current = i;
    tabButtons.forEach((b, n) => { b.setAttribute('aria-selected', String(n === i)); b.tabIndex = n === i ? 0 : -1; });
    views.forEach((v, n) => { v.el.hidden = n !== i; });
    refresh();
  }

  function refresh(): void {
    pauseBtn.textContent = pace.running ? 'Pause' : 'Resume';
    views[current].refresh();
  }

  const describe = (kind: BreakKind, value: number): string => (kind === 'scanline' ? `line ${value}` : `${kind} $${hex(value, 4)}`);

  const api: DebugPanel = {
    el,
    isOpen: () => !el.hidden,
    isRefreshing: () => timer !== 0,
    open() {
      if (!el.hidden) return;
      el.hidden = false;
      document.body.dataset.debug = 'open';
      select(current);
      timer = window.setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
      tabButtons[current].focus();
    },
    close() {
      if (el.hidden) return;
      el.hidden = true;
      delete document.body.dataset.debug;
      window.clearInterval(timer);
      timer = 0;
      bps.clear(); // a stop with nobody looking would leave the game frozen
      debug.trace(false);
      note = '';
      if (pausedByPanel) { pausedByPanel = false; pace.start(); }
    },
    toggle() { if (el.hidden) api.open(); else api.close(); },
    onBreak(kind, value) {
      if (el.hidden) { pace.start(); return; } // nobody is looking: the game carries on
      pausedByPanel = true;
      note = `Stopped at ${describe(kind, value)}`;
      deps.notify({ kind: 'info', text: `Breakpoint: ${describe(kind, value)}.` });
      select(1); // the Code tab, at the instruction it stopped on
    },
  };
  return api;
}
