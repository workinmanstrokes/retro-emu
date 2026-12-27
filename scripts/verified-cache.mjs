// Keeps a downloaded file only while it matches its pinned SHA-256: used for the homebrew ROMs.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Makes sure `out` holds the file with checksum `sha`. An existing file is hashed first: a match is kept, a
 * mismatch (corrupt or tampered cache) is replaced by a fresh download. A download that does not match is refused
 * and nothing is written. Returns 'cached', 'fetched' or 'replaced'.
 * @param {string} out
 * @param {string} sha
 * @param {() => Promise<Uint8Array>} download
 */
export async function ensureVerified(out, sha, download) {
  let existing = null;
  try { existing = await readFile(out); } catch { /* not cached yet */ }
  if (existing && sha256(existing) === sha) return 'cached';
  const bytes = Buffer.from(await download());
  const got = sha256(bytes);
  if (got !== sha) throw new Error(`${out}: downloaded checksum ${got} does not match the pinned ${sha}`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, bytes);
  return existing ? 'replaced' : 'fetched';
}
