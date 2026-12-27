// The service worker runs in a fake worker scope: no browser needed to pin what it caches and what it must never touch.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { stampServiceWorker } from '../../scripts/precache.ts';

const SOURCE = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://example.test/retro-emu/';

type Handler = (e: any) => void;
function boot(source: string, existing: string[] = []) {
  const handlers: Record<string, Handler> = {};
  const caches = new Map<string, Map<string, string>>(existing.map((n) => [n, new Map()]));
  const modes: Array<string | undefined> = [];
  const net: string[] = [];
  const key = (r: any): string => (typeof r === 'string' ? r : r.url ?? String(r));
  const cacheApi = {
    open: async (name: string) => {
      if (!caches.has(name)) caches.set(name, new Map());
      const c = caches.get(name)!;
      return {
        addAll: async (urls: any[]) => { for (const u of urls) { modes.push(u.cache); c.set(key(u), 'body:' + key(u)); } },
        match: async (r: any) => c.get(key(r)),
      };
    },
    keys: async () => [...caches.keys()],
    delete: async (n: string) => caches.delete(n),
    match: async (r: any, opts?: { ignoreSearch?: boolean }) => {
      const want = opts?.ignoreSearch ? key(r).split('?')[0] : key(r);
      for (const c of caches.values()) for (const [k, v] of c) if ((opts?.ignoreSearch ? k.split('?')[0] : k) === want) return v;
      return undefined;
    },
  };
  const self: any = {
    registration: { scope: SCOPE }, location: { origin: new URL(SCOPE).origin },
    addEventListener: (t: string, h: Handler) => { handlers[t] = h; },
    skipWaiting: () => Promise.resolve(), clients: { claim: () => Promise.resolve() },
  };
  class FakeRequest { constructor(public url: string, init: { cache?: string } = {}) { this.cache = init.cache; } cache?: string; }
  runInNewContext(source, { Request: FakeRequest, self, caches: cacheApi, URL, fetch: async (r: any) => { net.push(key(r)); return 'net:' + key(r); }, Promise });
  const life = async (type: string): Promise<void> => { let p: Promise<unknown> = Promise.resolve(); await handlers[type]({ waitUntil: (x: Promise<unknown>) => { p = x; } }); await p; };
  const request = async (url: string, init: { method?: string; mode?: string } = {}) => {
    let out: Promise<unknown> | undefined;
    handlers.fetch({ request: { url, method: init.method ?? 'GET', mode: init.mode ?? 'cors' }, respondWith: (p: Promise<unknown>) => { out = p; } });
    return out === undefined ? undefined : await out;
  };
  return { life, request, caches, net, modes };
}
test('precache requests bypass the HTTP cache, so a new worker never stores a stale page from a previous release', async () => {
  const sw = boot(built);
  await sw.life('install');
  expect(sw.modes).toEqual(['reload', 'reload', 'reload']);
});

test('lookups only search this release\'s cache, never another cache on the shared origin', async () => {
  const sw = boot(built, ['someone-else']);
  sw.caches.get('someone-else')!.set(SCOPE + 'assets/app-abc.js', 'foreign');
  await sw.life('install');
  sw.caches.get('retro-emu-v-one')!.delete(SCOPE + 'assets/app-abc.js');
  expect(await sw.request(SCOPE + 'assets/app-abc.js')).toBe('net:' + SCOPE + 'assets/app-abc.js');
});

const built = stampServiceWorker(SOURCE, ['index.html', 'assets/app-abc.js', 'manifest.webmanifest'], 'v-one');

test('install precaches the shell under a versioned cache name', async () => {
  const sw = boot(built);
  await sw.life('install');
  expect([...sw.caches.keys()]).toEqual(['retro-emu-v-one']);
  expect([...sw.caches.get('retro-emu-v-one')!.keys()].sort()).toEqual([
    SCOPE + 'assets/app-abc.js', SCOPE + 'index.html', SCOPE + 'manifest.webmanifest',
  ]);
});

test('activate deletes every older retro-emu cache and leaves other origins\' caches alone', async () => {
  const sw = boot(built, ['retro-emu-v-old', 'retro-emu-v-one', 'someone-else']);
  await sw.life('activate');
  expect([...sw.caches.keys()].sort()).toEqual(['retro-emu-v-one', 'someone-else']);
});

test('stamping a different file list or version changes the cache name, so each release gets a fresh cache', () => {
  expect(stampServiceWorker(SOURCE, ['index.html'], 'a')).not.toBe(stampServiceWorker(SOURCE, ['index.html'], 'b'));
  expect(built).not.toContain('__VERSION__');
});

test('shell files are served from the cache, ignoring the query string, and navigations fall back to the cached page offline', async () => {
  const sw = boot(built);
  await sw.life('install');
  expect(await sw.request(SCOPE + 'assets/app-abc.js')).toBe('body:' + SCOPE + 'assets/app-abc.js');
  expect(await sw.request(SCOPE + 'index.html?audio=message')).toBe('body:' + SCOPE + 'index.html');
  expect(await sw.request(SCOPE + '?audio=message', { mode: 'navigate' })).toBe('body:' + SCOPE + 'index.html');
  expect(sw.net).toEqual([]);
});

test('it never touches anything that is not a same-origin GET inside its scope, and never stores what it fetches', async () => {
  const sw = boot(built);
  await sw.life('install');
  expect(await sw.request('https://other.test/rom.nes')).toBeUndefined();
  expect(await sw.request(SCOPE + 'index.html', { method: 'POST' })).toBeUndefined();
  expect(await sw.request('https://example.test/elsewhere/x.js')).toBeUndefined();
  expect(await sw.request('blob:https://example.test/1234')).toBeUndefined();
  // An uncached same-scope GET goes to the network and is not added to the cache (no ROMs, no saves, ever).
  expect(await sw.request(SCOPE + 'mystery.nes')).toBe('net:' + SCOPE + 'mystery.nes');
  expect([...sw.caches.get('retro-emu-v-one')!.keys()]).not.toContain(SCOPE + 'mystery.nes');
});
