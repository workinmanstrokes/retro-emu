# Test ROM and test vector sources

Everything here is fetched by `scripts/fetch-test-roms.mjs` into the git-ignored `tests/roms/cache/`.
No game ROMs or BIOS files are used.

| Source | Commit | Fetched paths | Licence |
| --- | --- | --- | --- |
| https://github.com/christopherpow/nes-test-roms | `95d8f621ae55cee0d09b91519a8989ae0e64753b` | `other/nestest.nes`, `other/nestest.log`, `instr_test-v5/rom_singles/*`, `instr_timing/instr_timing.nes`, `cpu_interrupts_v2/cpu_interrupts.nes`, `cpu_interrupts_v2/rom_singles/*`, `ppu_vbl_nmi/rom_singles/*`, `sprite_hit_tests_2005.10.05/*.nes`, `sprite_overflow_tests/*.nes`, `apu_test/rom_singles/*`, `mmc3_test_2/rom_singles/*` | The repo has no licence file. It is a collection of freely distributed test ROMs by their authors (nestest by kevtris; blargg's suites; others), fetched for testing only and never committed. |
| https://github.com/SingleStepTests/65x02 | `2f6980a2d95757486c7bee24355c360e40e2a224` | `nes6502/v1/*.json` | MIT |
