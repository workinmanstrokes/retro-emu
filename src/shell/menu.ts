// The menu: Open ROM, Recent, Save/Load state 1-3, Reset, Stats, Debug. Plain DOM; every row is a 48 px target.
import type { RecentRom } from './storage';

export interface MenuActions {
  openRom(): void;
  openRecent(id: string): void;
  recent(): Promise<RecentRom[]>;
  saveState(slot: number): void;
  loadState(slot: number): void;
  reset(hard: boolean): void;
  toggleStats(): boolean;
  debugAvailable(): boolean;
  toggleDebug(): void;
}

const SLOTS = [1, 2, 3];

export function createMenu(a: MenuActions): { button: HTMLButtonElement; panel: HTMLElement; close(): void } {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'menu-button';
  button.textContent = 'Menu';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');

  const panel = document.createElement('nav');
  panel.id = 'menu';
  panel.setAttribute('role', 'menu');
  panel.hidden = true;

  const close = (): void => { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); };
  const row = (label: string, onClick: () => void, keepOpen = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = label;
    b.addEventListener('click', () => { if (!keepOpen) close(); onClick(); });
    return b;
  };
  const group = (title: string): HTMLElement => {
    const g = document.createElement('div');
    g.className = 'group';
    const h = document.createElement('h2');
    h.textContent = title;
    g.append(h);
    return g;
  };

  const recent = group('Recent');
  const slots = group('Save states');
  const slotRow = document.createElement('div');
  slotRow.className = 'slots';
  for (const s of SLOTS) slotRow.append(row(`Save ${s}`, () => a.saveState(s)));
  for (const s of SLOTS) slotRow.append(row(`Load ${s}`, () => a.loadState(s)));
  slots.append(slotRow);

  const debug = row('Debug', () => a.toggleDebug());
  const stats = row('Stats', () => { stats.setAttribute('aria-pressed', String(a.toggleStats())); }, true);
  stats.setAttribute('aria-pressed', 'false');
  panel.append(
    row('Open ROM', () => a.openRom()),
    recent,
    slots,
    row('Reset', () => a.reset(false)),
    row('Power cycle', () => a.reset(true)),
    stats,
    debug,
  );

  async function refresh(): Promise<void> {
    recent.querySelectorAll('button, p').forEach((n) => n.remove());
    let list: RecentRom[] = [];
    try { list = await a.recent(); } catch { /* storage unavailable: show the empty list */ }
    if (!list.length) {
      const p = document.createElement('p');
      p.textContent = 'No games opened yet.';
      recent.append(p);
    }
    for (const r of list) recent.append(row(r.name, () => a.openRecent(r.id)));
    debug.disabled = !a.debugAvailable();
    debug.title = debug.disabled ? 'The debug panel arrives with a later update.' : '';
  }

  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) void refresh();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target as Node) && e.target !== button) close();
  });
  return { button, panel, close };
}
