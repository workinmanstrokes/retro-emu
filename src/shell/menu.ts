// The menu: Open ROM, Recent, Save/Load state 1-3, Reset, Stats, Debug. Plain DOM; every row is a 48 px target.
import type { RecentRom } from './storage';
import { DEFAULT_SETTINGS, type ControlSettings } from './settings';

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
  removeRecent?(id: string): Promise<void>;
  settings?(): ControlSettings;
  updateSettings?(s: ControlSettings): void;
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
  const controls = group('Touch controls');
  if (a.settings && a.updateSettings) {
    const slider = (label: string, min: number, max: number, step: number, get: (s: ControlSettings) => number, set: (s: ControlSettings, v: number) => void): HTMLElement => {
      const wrap = document.createElement('label');
      wrap.className = 'setting';
      const input = document.createElement('input');
      input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String(step);
      input.value = String(get(a.settings!()));
      input.setAttribute('aria-label', label);
      input.addEventListener('input', () => { const s = { ...a.settings!() }; set(s, Number(input.value)); a.updateSettings!(s); });
      wrap.append(document.createTextNode(label), input);
      return wrap;
    };
    const haptics = document.createElement('label');
    haptics.className = 'setting';
    const box = document.createElement('input');
    box.type = 'checkbox'; box.checked = a.settings().haptics;
    box.addEventListener('change', () => a.updateSettings!({ ...a.settings!(), haptics: box.checked }));
    haptics.append(document.createTextNode('Vibration'), box);
    controls.append(
      slider('Size', 0.8, 1.4, 0.05, (s) => s.scale, (s, v) => { s.scale = v; }),
      slider('Opacity', 0.35, 1, 0.05, (s) => s.opacity, (s, v) => { s.opacity = v; }),
      slider('Raise from bottom', 0, 64, 4, (s) => s.lift, (s, v) => { s.lift = v; }),
      haptics,
      row('Reset controls', () => a.updateSettings!({ ...DEFAULT_SETTINGS }), true),
    );
  }
  panel.append(
    row('Open ROM', () => a.openRom()),
    recent,
    slots,
    row('Reset', () => a.reset(false)),
    row('Power cycle', () => a.reset(true)),
    stats,
    debug,
    controls,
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
    for (const r of list) {
      const line = document.createElement('div');
      line.className = 'recent-row';
      line.append(row(r.name, () => a.openRecent(r.id)));
      if (a.removeRecent) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'recent-remove';
        del.textContent = 'Remove';
        del.setAttribute('aria-label', `Remove ${r.name} from this device`);
        del.addEventListener('click', () => { void a.removeRecent?.(r.id).then(refresh); });
        line.append(del);
      }
      recent.append(line);
    }
    debug.disabled = !a.debugAvailable();
    debug.title = debug.disabled ? 'This system has no debug panel.' : '';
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
