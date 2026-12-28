// Touch-control settings the player can tune to their hand, persisted on the device.
// Pure parsing/clamping lives here so it is unit-testable without a DOM.
export interface ControlSettings {
  /** Multiplier on the D-pad and button sizes, 0.8-1.4. */
  scale: number;
  /** How solid the pad looks, 0.35-1. Lower lets more of the game show through. */
  opacity: number;
  /** How far the pad is raised from the bottom edge, in CSS px, 0-64. */
  lift: number;
  /** Short vibration when a direction or button first registers. */
  haptics: boolean;
}

export const DEFAULT_SETTINGS: ControlSettings = { scale: 1, opacity: 1, lift: 0, haptics: true };
export const SETTINGS_KEY = 'retro-emu:controls:v1';

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** Anything stored by an older build, hand-edited, or corrupt becomes a safe, in-range setting. */
export function sanitizeSettings(raw: unknown): ControlSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ControlSettings, unknown>>;
  return {
    scale: clamp(r.scale, 0.8, 1.4, DEFAULT_SETTINGS.scale),
    opacity: clamp(r.opacity, 0.35, 1, DEFAULT_SETTINGS.opacity),
    lift: Math.round(clamp(r.lift, 0, 64, DEFAULT_SETTINGS.lift)),
    haptics: typeof r.haptics === 'boolean' ? r.haptics : DEFAULT_SETTINGS.haptics,
  };
}

export interface SettingsStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function loadSettings(store: SettingsStore): ControlSettings {
  try {
    const text = store.getItem(SETTINGS_KEY);
    return sanitizeSettings(text ? JSON.parse(text) : null);
  } catch { return { ...DEFAULT_SETTINGS }; }
}

export function saveSettings(store: SettingsStore, s: ControlSettings): ControlSettings {
  const clean = sanitizeSettings(s);
  try { store.setItem(SETTINGS_KEY, JSON.stringify(clean)); } catch { /* private mode: settings just don't stick */ }
  return clean;
}

/** Pushes the settings into the CSS variables styles.css sizes and fades the pad with. */
export function applySettings(el: HTMLElement, s: ControlSettings): void {
  el.style.setProperty('--control-scale', String(s.scale));
  el.style.setProperty('--control-opacity', String(s.opacity));
  el.style.setProperty('--control-lift', `${s.lift}px`);
}
