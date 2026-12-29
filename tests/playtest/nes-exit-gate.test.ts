import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// VEX red flag (Game Test Lab, 5.3/C): expanding into SNES/Genesis before
// the NES S25 exit gate passes would multiply unvalidated touch,
// performance, and storage debt across three systems. This test makes that
// ordering enforceable instead of a note someone can overlook: while
// docs/COMPATIBILITY.md says the gate is PENDING, no SNES/Genesis/Sega code
// may land under src/. Flip the gate to PASSED only with the dated,
// screenshot-backed S25 evidence docs/S25-PLAYTEST.md requires.

const root = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [relative(root, path)];
  });
}

describe('NES exit gate', () => {
  const compatibility = readFileSync(
    join(root, 'docs/COMPATIBILITY.md'),
    'utf8',
  );
  const gatePassed = /^NES exit gate:\s*PASSED\b/m.test(compatibility);

  it('states the gate status explicitly', () => {
    expect(compatibility).toMatch(/^NES exit gate:\s*(PENDING|PASSED)\b/m);
  });

  it('requires dated S25 evidence before the gate can pass', () => {
    if (!gatePassed) return;
    expect(compatibility).toMatch(/\|\s*20\d\d-\d\d-\d\d\s*\|[^\n]*Galaxy S25/);
  });

  it('blocks SNES/Genesis code until the NES S25 gate passes', () => {
    if (gatePassed) return;
    const offenders = walk(join(root, 'src')).filter((path) =>
      /(^|[/\\])(snes|genesis|sega)([/\\]|[-_.])/i.test(path),
    );
    expect(
      offenders,
      'SNES/Genesis work is gated on the NES S25 exit gate ' +
        '(docs/S25-PLAYTEST.md); finish and record that playtest first',
    ).toEqual([]);
  });
});
