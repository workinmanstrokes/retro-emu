// Wires the shell together: video, audio, input, saves, scheduler, stats and menu around one `Core`.
import type { Core } from '../core/core';
import { Nes } from '../nes/nes';
import { createAudio } from './audio';
import { GamepadInput } from './input-gamepad';
import { InputHub } from './input';
import { mountTouchPad } from './input-touch';
import { createDebugPanel, type DebugPanel } from './debug/panel';
import { createMenu } from './menu';
import { createRomPicker } from './rom-picker';
import { Scheduler } from './scheduler';
import { Session, type Notice } from './session';
import { Stats } from './stats';
import { createStore, watchBattery } from './storage';
import { applySettings, loadSettings, saveSettings } from './settings';
import { Video } from './video';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

export async function boot(root: HTMLElement): Promise<void> {
  const now = (): number => performance.now();
  const core: Core = new Nes();

  // ---- page skeleton -------------------------------------------------------------------------------
  const canvas = el('canvas', { id: 'screen', width: 256, height: 240 });
  const toast = el('div', { id: 'toast' });
  toast.setAttribute('role', 'status');
  const statsBox = el('pre', { id: 'stats', hidden: true });
  const title = el('span', { id: 'title', textContent: 'Retro Emu' });
  const openBtn = el('button', { id: 'open-rom', type: 'button', textContent: 'Open a NES game' });
  const welcome = el('div', { id: 'welcome' }, el('p', { textContent: 'Pick a .nes file from your device to play (extract .zip files first). Games and saves stay on this device; recent games reopen from Menu without re-picking the file. Tip: use your browser menu to install Retro Emu to your home screen.' }), openBtn);
  const fatalMsg = el('p', { id: 'fatal-message' });
  const fatalReset = el('button', { type: 'button', textContent: 'Restart game' });
  const fatalOpen = el('button', { type: 'button', textContent: 'Open another ROM' });
  const fatal = el('div', { id: 'fatal', hidden: true }, el('h2', { textContent: 'The game stopped' }), fatalMsg, el('div', { className: 'row' }, fatalReset, fatalOpen));
  fatal.setAttribute('role', 'alert');
  const stage = el('main', { className: 'stage' }, canvas, welcome, fatal, statsBox, toast);
  const controls = el('section', { className: 'controls' });
  const bar = el('header', { className: 'bar' }, title);
  root.append(bar, stage, controls);

  // ---- services ------------------------------------------------------------------------------------
  const video = new Video(canvas);
  video.clear();
  const store = createStore(indexedDB);
  const audio = await createAudio(now, { forceMessage: new URLSearchParams(location.search).get('audio') === 'message' });
  core.setSampleRate(audio.sampleRate);
  const syncAudioState = (): void => { document.body.dataset.audio = audio.state(); };
  audio.onStateChange(syncAudioState);
  syncAudioState();
  document.body.dataset.audioMode = audio.mode;

  const stats = new Stats();
  let statsOn = false;
  let statsShownAt = 0;
  const hub = new InputHub((mask) => { core.setButtons(0, mask); document.body.dataset.pad = String(mask); });
  const pads = new GamepadInput(hub);

  let noticeTimer = 0;
  const notify = (n: Notice): void => {
    toast.textContent = n.text;
    toast.dataset.kind = n.kind;
    toast.classList.add('show');
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => toast.classList.remove('show'), n.kind === 'info' ? 2500 : 6000);
  };

  let panel: DebugPanel | null = null; // built below, once the scheduler it pauses exists
  const scheduler = new Scheduler(core, audio, now, {
    onBreak: (kind, value) => panel?.onBreak(kind, value),
    beforeTick: () => pads.poll(),
    onVideo: () => video.draw(core.frame()),
    onStart: () => stats.breakGap(),
    onFrame: (ms, ran, ts) => {
      if (ran > 0) hub.frameDone();
      stats.record(ts, ms, ran, audio.underruns());
      const t = now();
      if (statsOn && t - statsShownAt > 250) { statsShownAt = t; statsBox.textContent = Stats.format(stats.snapshot(t)); }
    },
    onError: (message) => { fatalMsg.textContent = message; fatal.hidden = false; document.body.dataset.state = 'stopped'; },
  });
  const session = new Session(core, store, scheduler, notify);
  session.onLoaded = (name, detail) => {
    title.textContent = name.replace(/\.[^.]+$/, '');
    title.title = detail;
    welcome.hidden = true;
    fatal.hidden = true;
    document.body.dataset.state = 'playing';
    stats.begin(now(), audio.underruns()); // the pass-bar numbers count from the game's start
    video.draw(core.frame());
  };
  session.onStateLoaded = () => {
    if (!fatal.hidden) { fatal.hidden = true; document.body.dataset.state = 'playing'; }
  };

  // ---- menu, picker, input -------------------------------------------------------------------------
  let settings = loadSettings(localStorage);
  applySettings(controls, settings);
  // Ask the browser not to evict the ROM library/saves under storage pressure; refusal is fine.
  void navigator.storage?.persist?.().catch(() => false);
  const picker = createRomPicker((name, bytes) => { void session.openRom(name, bytes); }, notify);
  openBtn.addEventListener('click', picker.open);
  const menu = createMenu({
    openRom: picker.open,
    openRecent: (id) => { void session.openRecent(id); },
    recent: () => store.recentRoms(),
    saveState: (s) => { void session.saveState(s); },
    loadState: (s) => { void session.loadState(s); },
    reset: (hard) => { fatal.hidden = true; session.reset(hard); },
    toggleStats: () => { statsOn = !statsOn; statsBox.hidden = !statsOn; statsShownAt = 0; return statsOn; },
    debugAvailable: () => !!core.debug,
    toggleDebug: () => panel?.toggle(),
    removeRecent: async (id) => { await store.deleteRom?.(id); },
    settings: () => settings,
    updateSettings: (s) => { settings = saveSettings(localStorage, s); applySettings(controls, settings); },
  });
  bar.append(menu.button);
  root.append(menu.panel);
  if (core.debug) {
    panel = createDebugPanel({ debug: core.debug, pace: scheduler, notify, redraw: () => video.draw(core.frame()) });
    document.body.append(panel.el);
  }
  fatalReset.addEventListener('click', () => { fatal.hidden = true; session.reset(true); });
  fatalOpen.addEventListener('click', picker.open);
  mountTouchPad(controls, hub, () => settings.haptics);

  // Typing in a debug field or activating a button/menu must not press game buttons (nor have its keys swallowed).
  const typing = (e: KeyboardEvent): boolean => e.target instanceof Element && e.target.closest('input, select, textarea, button, #menu') !== null;
  addEventListener('keydown', (e) => { if (!typing(e) && !e.repeat && hub.key(e.code, true)) e.preventDefault(); });
  addEventListener('keyup', (e) => { if (!typing(e) && hub.key(e.code, false)) e.preventDefault(); });
  addEventListener('blur', () => hub.releaseAll());

  // ---- lifecycle -----------------------------------------------------------------------------------
  // Mobile browsers keep sound locked until a gesture: the first tap anywhere unlocks it.
  const unlock = (): void => { if (audio.state() !== 'running') void audio.resume().catch(() => {}).then(syncAudioState); };
  for (const ev of ['pointerup', 'touchend', 'mousedown', 'keydown', 'click']) document.addEventListener(ev, unlock, { capture: true, passive: true });

  document.addEventListener('visibilitychange', () => scheduler.onVisibility(document.hidden));
  watchBattery(
    store,
    () => session.battery(),
    document,
    window,
    (err) => notify({ kind: 'error', text: `Couldn't save game progress: ${err instanceof Error ? err.message : String(err)}` }),
    30_000,
  );
  void holdScreenAwake();

  (window as any).__retro = { stats: () => stats.snapshot(now()), core, scheduler, audio, debug: panel };
  document.body.dataset.ready = '1';
}

/** Keeps the phone's screen on while playing; quietly does nothing where unsupported or refused. */
async function holdScreenAwake(): Promise<void> {
  const take = async (): Promise<void> => { try { await (navigator as any).wakeLock?.request('screen'); } catch { /* refused: fine */ } };
  await take();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void take(); });
}
