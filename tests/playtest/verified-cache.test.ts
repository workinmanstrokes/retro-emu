import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ensureVerified } from '../../scripts/verified-cache.mjs';

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const good = Buffer.from('the pinned file');

async function setup(existing: Buffer | null): Promise<{ out: string; calls: { n: number } }> {
  const dir = await mkdtemp(join(tmpdir(), 'verified-cache-'));
  const out = join(dir, 'sub', 'game.nes');
  if (existing) { await (await import('node:fs/promises')).mkdir(join(dir, 'sub')); await writeFile(out, existing); }
  return { out, calls: { n: 0 } };
}

describe('ensureVerified', () => {
  test('a cached file with the pinned checksum is kept and not downloaded again', async () => {
    const { out, calls } = await setup(good);
    const r = await ensureVerified(out, sha(good), async () => { calls.n++; return good; });
    expect(r).toBe('cached');
    expect(calls.n).toBe(0);
  });

  test('a cached file with a different checksum is re-downloaded and replaced', async () => {
    const { out, calls } = await setup(Buffer.from('corrupt or tampered'));
    const r = await ensureVerified(out, sha(good), async () => { calls.n++; return good; });
    expect(r).toBe('replaced');
    expect(calls.n).toBe(1);
    expect(await readFile(out)).toEqual(good);
  });

  test('a missing file is downloaded', async () => {
    const { out } = await setup(null);
    expect(await ensureVerified(out, sha(good), async () => good)).toBe('fetched');
    expect(await readFile(out)).toEqual(good);
  });

  test('a download that does not match the checksum is refused and nothing is written', async () => {
    const { out } = await setup(null);
    await expect(ensureVerified(out, sha(good), async () => Buffer.from('wrong'))).rejects.toThrow(/checksum/);
    await expect(readFile(out)).rejects.toThrow();
  });
});
