// Build step for the service worker: stamps in the list of files vite emitted and a version derived from their
// content, so every release that changes a byte gets a fresh cache name and the old one is deleted on activate.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

const SHELL = /\/\*SHELL\*\/.*?\/\*END\*\//s;

/** Returns the worker source with its precache list and version filled in. */
export function stampServiceWorker(source: string, files: string[], version: string): string {
  return source.replace(SHELL, `/*SHELL*/${JSON.stringify(files)}/*END*/`).replaceAll('__VERSION__', version);
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

export function precachePlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'retro-emu-precache',
    apply: 'build',
    configResolved: (c) => { outDir = c.build.outDir; },
    closeBundle() {
      const files = walk(outDir).map((f) => relative(outDir, f).split('\\').join('/')).filter((f) => f !== 'sw.js').sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const sw = join(outDir, 'sw.js');
      writeFileSync(sw, stampServiceWorker(readFileSync(sw, 'utf8'), files, hash.digest('hex').slice(0, 10)));
    },
  };
}
