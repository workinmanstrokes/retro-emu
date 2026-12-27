// Fetches public test ROMs and CPU test vectors into tests/roms/cache/ (git-ignored).
// Idempotent: files already present are skipped. Writes nothing outside the cache.
// Sources, commits and licences are recorded in tests/roms/SOURCES.md.
import { createHash } from 'node:crypto';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CACHE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'roms', 'cache');

const SOURCES = [
  {
    repo: 'christopherpow/nes-test-roms',
    sha: '95d8f621ae55cee0d09b91519a8989ae0e64753b',
    dest: 'nes-test-roms',
    // A trailing "/*" lists the directory; "/*.ext" lists it and keeps matching names.
    paths: [
      'other/nestest.nes',
      'other/nestest.log',
      'instr_test-v5/rom_singles/*',
      'instr_timing/instr_timing.nes',
      'cpu_interrupts_v2/cpu_interrupts.nes',
      'cpu_interrupts_v2/rom_singles/*',
      'ppu_vbl_nmi/rom_singles/*',
      'sprite_hit_tests_2005.10.05/*.nes',
      'sprite_overflow_tests/*.nes',
      'apu_test/rom_singles/*',
      'mmc3_test_2/rom_singles/*',
    ],
  },
  {
    repo: 'SingleStepTests/65x02',
    sha: '2f6980a2d95757486c7bee24355c360e40e2a224',
    dest: 'SingleStepTests-65x02',
    paths: ['nes6502/v1/*'],
  },
];

// Freely licensed homebrew games for the playtest (tests/e2e/playtest.spec.ts). Each is one release asset pinned by
// URL and SHA-256; the tag commit and licence are recorded in tests/roms/SOURCES.md. The download is refused if the
// checksum differs. Cached under tests/roms/cache/homebrew/ (git-ignored): the ROMs are never committed.
const HOMEBREW = [
  { file: 'nova.nes', url: 'https://github.com/NovaSquirrel/NovaTheSquirrel/releases/download/v1.0.6a/nova.nes', sha256: 'e4780e90b9d1587489bfb797d2ca395be21371ea9262fa9f87f99324ec6960ab' },
  { file: 'runner.nes', url: 'https://github.com/zorchenhimer/nes-runner/releases/download/v1/runner.nes', sha256: '1a67bfabdde2d96eacb04eb7f9d17e8da6c082d4976c318315fe31e2d19b4384' },
  { file: 'twin_dragons.nes', url: 'https://github.com/Garydos/twin-dragons-nes/releases/download/alpha-v1.0/twin_dragons.nes', sha256: 'dc03a714636b0fd0cf2246475073baba1fcc82ba9d4ac7e55cac5ea8804f0598' },
];

const headers = { 'User-Agent': 'retro-emu-fetch', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };

async function get(url, attempts = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return res;
    } catch (e) {
      if (i >= attempts) throw new Error(`GET ${url} failed: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
}

async function exists(p) {
  try { return (await stat(p)).isFile(); } catch { return false; }
}

async function list(repo, sha, dir) {
  const res = await get(`https://api.github.com/repos/${repo}/contents/${dir}?ref=${sha}`);
  return (await res.json()).filter((e) => e.type === 'file').map((e) => e.path);
}

async function expand({ repo, sha }, pattern) {
  if (!pattern.includes('*')) return [pattern];
  const slash = pattern.lastIndexOf('/');
  const dir = pattern.slice(0, slash);
  const glob = pattern.slice(slash + 1); // "*" or "*.ext"
  const suffix = glob.slice(1);
  return (await list(repo, sha, dir)).filter((p) => p.endsWith(suffix));
}

let fetched = 0, skipped = 0;
for (const src of SOURCES) {
  for (const pattern of src.paths) {
    const files = await expand(src, pattern);
    if (files.length === 0) throw new Error(`No files matched ${src.repo}:${pattern}`);
    for (const path of files) {
      const out = join(CACHE, src.dest, path);
      if (await exists(out)) { skipped++; continue; }
      const res = await get(`https://raw.githubusercontent.com/${src.repo}/${src.sha}/${path}`);
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, Buffer.from(await res.arrayBuffer()));
      fetched++;
      console.log(`fetched ${src.dest}/${path}`);
    }
  }
}
for (const h of HOMEBREW) {
  const out = join(CACHE, 'homebrew', h.file);
  if (await exists(out)) { skipped++; continue; }
  const bytes = Buffer.from(await (await get(h.url)).arrayBuffer());
  const sum = createHash('sha256').update(bytes).digest('hex');
  if (sum !== h.sha256) throw new Error(`${h.url}: checksum ${sum} does not match the pinned ${h.sha256}`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, bytes);
  fetched++;
  console.log(`fetched homebrew/${h.file}`);
}
console.log(`done: ${fetched} fetched, ${skipped} already present`);
