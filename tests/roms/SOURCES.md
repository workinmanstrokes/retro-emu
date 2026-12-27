# Test ROM and test vector sources

Everything here is fetched by `scripts/fetch-test-roms.mjs` into the git-ignored `tests/roms/cache/`.
No game ROMs or BIOS files are used.

| Source | Commit | Fetched paths | Licence |
| --- | --- | --- | --- |
| https://github.com/christopherpow/nes-test-roms | `95d8f621ae55cee0d09b91519a8989ae0e64753b` | `other/nestest.nes`, `other/nestest.log`, `instr_test-v5/rom_singles/*`, `instr_timing/instr_timing.nes`, `cpu_interrupts_v2/cpu_interrupts.nes`, `cpu_interrupts_v2/rom_singles/*`, `ppu_vbl_nmi/rom_singles/*`, `sprite_hit_tests_2005.10.05/*.nes`, `sprite_overflow_tests/*.nes`, `apu_test/rom_singles/*`, `mmc3_test_2/rom_singles/*` | The repo has no licence file. It is a collection of freely distributed test ROMs by their authors (nestest by kevtris; blargg's suites; others), fetched for testing only and never committed. |
| https://github.com/SingleStepTests/65x02 | `2f6980a2d95757486c7bee24355c360e40e2a224` | `nes6502/v1/*.json` | MIT |

## Homebrew games (playtest)

Used only by `tests/e2e/playtest.spec.ts`. Each is one release asset, pinned by URL and SHA-256 (the fetch script hashes
a cached copy too and re-downloads on a mismatch, and refuses a download whose checksum differs). They are cached in
`tests/roms/cache/homebrew/` and are fetch-only: this repository never stores or redistributes them. Licences were read
from each repo's LICENSE file and also from its README and credits, to find any art, music or code under other terms.

| Game | Mapper | Release asset (URL) | Tag commit | SHA-256 | Licence |
| --- | --- | --- | --- | --- | --- |
| nes-runner v1 (Zorchenhimer), has music | MMC1 (mapper 1), battery | https://github.com/zorchenhimer/nes-runner/releases/download/v1/runner.nes | `47537be0ccb8baeb8462547a1c08888ee2a6cfac` | `1a67bfabdde2d96eacb04eb7f9d17e8da6c082d4976c318315fe31e2d19b4384` | MIT |
| Thwaite v0.04 (Damian Yerrick), has music | NROM (mapper 0) | https://github.com/pinobatch/thwaite-nes/releases/download/v0.04/thwaite.nes | `ccd27ccbe3e201755b86c1b5f932b2e11ba74110` | `a2df24d9c9f72e56c2fdc4c703becc47a5700ad0158da8208247635ebeb3779c` | GPL-3.0-or-later |
| RHDE: Furniture Fight v0.07 (Damian Yerrick) | NROM (mapper 0), CHR RAM | https://github.com/pinobatch/rhde-nes/releases/download/v0.07/rhde.nes | `71b18aeb54fefa16373cb3ad2996a2aff90181b5` | `b2c4748a5b3651e393572046daf126213653b58b55472cdfdf4b863834dd0241` | GNU All-Permissive License |

What the README, credits and licence notes say, per game:

- **nes-runner** ([README](https://github.com/zorchenhimer/nes-runner/blob/47537be0ccb8baeb8462547a1c08888ee2a6cfac/README.md), [LICENSE.md](https://github.com/zorchenhimer/nes-runner/blob/47537be0ccb8baeb8462547a1c08888ee2a6cfac/LICENSE.md)):
  the README states "MIT" for the whole repo and names no separate asset terms; the repo has one contributor.
  Two things are not spelled out and are noted rather than assumed: the music was commissioned (commit "Add final music"),
  and the sound driver in `sound/` is the FamiTracker NSF driver by jsr, which carries no licence text in the repo.
  The use here (fetching the author's own release for local testing, never redistributing it) rests on the repo-wide MIT grant.
- **Thwaite** ([README](https://github.com/pinobatch/thwaite-nes/blob/ccd27ccbe3e201755b86c1b5f932b2e11ba74110/README.md)):
  credits list program, graphics and music by Damian Yerrick, plus extra music by Beethoven (public domain). The program
  is GPL-3.0-or-later; some less game-specific source files are under a zlib-like licence. GPL conditions apply to anyone who
  redistributes it (source offer, same licence); this repo does not redistribute it.
- **RHDE** ([README](https://github.com/pinobatch/rhde-nes/blob/71b18aeb54fefa16373cb3ad2996a2aff90181b5/README.md)):
  distributed under the GNU All-Permissive License (copying and distribution permitted in any medium without royalty if the
  notice is kept); one author, no third-party assets named.

Dropped after checking (so not fetched):

- **Nova the Squirrel** (GPL-3.0 code, but the [README](https://github.com/NovaSquirrel/NovaTheSquirrel/blob/master/README.md)
  puts graphics and levels under CC BY-NC-SA 4.0 and says: "Do not involve this game with AI-assisted projects. I do not
  want it to be used to demo or promote anything that was not 100% made by humans", and prefers it not be bundled). This
  project is AI-assisted, so the author's stated wish is respected.
- **Twin Dragons** (zlib code, but its [README](https://github.com/Garydos/twin-dragons-nes/blob/master/README.md) lists
  artwork from another author under CC-BY 3.0 and music and sound effects by Shiru marked "all rights reserved").

No MMC3 homebrew with a clearly stated licence and a prebuilt release was found; MMC3 is covered by the `mmc3_test_2` suite.
