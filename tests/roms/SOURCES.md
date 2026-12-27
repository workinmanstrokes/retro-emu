# Test ROM and test vector sources

Everything here is fetched by `scripts/fetch-test-roms.mjs` into the git-ignored `tests/roms/cache/`.
No game ROMs or BIOS files are used.

| Source | Commit | Fetched paths | Licence |
| --- | --- | --- | --- |
| https://github.com/christopherpow/nes-test-roms | `95d8f621ae55cee0d09b91519a8989ae0e64753b` | `other/nestest.nes`, `other/nestest.log`, `instr_test-v5/rom_singles/*`, `instr_timing/instr_timing.nes`, `cpu_interrupts_v2/cpu_interrupts.nes`, `cpu_interrupts_v2/rom_singles/*`, `ppu_vbl_nmi/rom_singles/*`, `sprite_hit_tests_2005.10.05/*.nes`, `sprite_overflow_tests/*.nes`, `apu_test/rom_singles/*`, `mmc3_test_2/rom_singles/*` | The repo has no licence file. It is a collection of freely distributed test ROMs by their authors (nestest by kevtris; blargg's suites; others), fetched for testing only and never committed. |
| https://github.com/SingleStepTests/65x02 | `2f6980a2d95757486c7bee24355c360e40e2a224` | `nes6502/v1/*.json` | MIT |

## Homebrew games (playtest)

Freely licensed games used only by `tests/e2e/playtest.spec.ts`. Each is one release asset, pinned by URL and SHA-256
(the fetch script refuses a download whose checksum differs), cached in `tests/roms/cache/homebrew/` and never committed.
All three licences allow free use and redistribution, but the ROMs are still fetched rather than stored in the repo.

| Game | Mapper | Release asset (URL) | Tag commit | SHA-256 | Licence |
| --- | --- | --- | --- | --- | --- |
| Nova the Squirrel 1.0.6a (NovaSquirrel), has music | MMC1 (mapper 1), 256 KB PRG, battery | https://github.com/NovaSquirrel/NovaTheSquirrel/releases/download/v1.0.6a/nova.nes | `02a3913f72713ec2e3d1c34fbd39541cd45179a0` | `e4780e90b9d1587489bfb797d2ca395be21371ea9262fa9f87f99324ec6960ab` | GPL-3.0 (`LICENSE.txt` in the repo) |
| nes-runner v1 (Zorchenhimer), has music | MMC1 (mapper 1), 64 KB PRG, battery | https://github.com/zorchenhimer/nes-runner/releases/download/v1/runner.nes | `47537be0ccb8baeb8462547a1c08888ee2a6cfac` | `1a67bfabdde2d96eacb04eb7f9d17e8da6c082d4976c318315fe31e2d19b4384` | MIT (`LICENSE.md`) |
| Twin Dragons alpha-v1.0 (Garydos) | NROM (mapper 0) | https://github.com/Garydos/twin-dragons-nes/releases/download/alpha-v1.0/twin_dragons.nes | `d9dcae399fb7908d739d91feaf6b1b64fec60c12` | `dc03a714636b0fd0cf2246475073baba1fcc82ba9d4ac7e55cac5ea8804f0598` | zlib (`LICENSE`) |

No MMC3 homebrew with a clear licence and a prebuilt release was found; MMC3 is covered by the `mmc3_test_2` suite instead.
