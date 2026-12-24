// Vite 8 (rolldown) refuses a source file that is not valid UTF-8, and only the bundle build notices.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'cache' || e.name === 'node_modules') return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|mjs|js|json|md|css|html)$/.test(e.name) ? [p] : [];
  });

test('every source and test file is valid UTF-8 without double-encoded characters', () => {
  const bad: string[] = [];
  const dec = new TextDecoder('utf-8', { fatal: true });
  for (const f of [...walk(join(root, 'src')), ...walk(join(root, 'tests'))]) {
    try {
      const s = dec.decode(readFileSync(f));
      if (s.includes('\u00c2\u00a7') || s.includes('\u00c3\u0082')) bad.push(`${f} (double-encoded)`);
    } catch { bad.push(`${f} (invalid UTF-8)`); }
  }
  expect(bad).toEqual([]);
});
