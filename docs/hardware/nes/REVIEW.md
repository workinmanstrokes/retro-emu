# NES notes: research-gate review

Date: 2026-12-23. Result: **passed, 0 open errors.**

## How the notes were checked
- An independent reviewer agent fetched the cited sources fresh (NESdev wiki pages as raw wikitext, and the test-ROM readmes at nes-test-roms commit `95d8f621ae55cee0d09b91519a8989ae0e64753b`). It checked 62 specific facts the emulator will be built and tested on: timings, register bit layouts, loopy scroll rules, sprite evaluation, mapper registers, header layout, the controller protocol and the mixer.
- First pass: 58 correct, 1 critical error, 2 important gaps.
  - **Critical:** the sprite-0 "bottom of screen" rule was stated in screen rows. It is really an OAM-Y effect (Y+1 offset, and scanline 240 is never drawn).
  - **Important:** the noise shift register's power-up value (it is 1, per APU Noise).
  - **Important:** the expected results for the `05`/`07`/`08` NMI timing tests were missing. They are now in `ppu-nmi-timing.md`.
- Fix round 1 corrected all three. A scoped re-review checked each corrected fact against its source line: all addressed, no new errors.

## Disagreements between sources, and how they were settled
- **OAM DMA 513/514 cycles:** the sources agree once read together. The extra cycle depends on get/put parity at the write. The same parity must drive OAM DMA, DMC DMA and the frame counter.
- **NMI sets the I flag:** yes (CPU interrupts, Status flags; Visual 6502). The older 6502_cpu.txt is superseded.
- **MMC3 revisions:** `5-MMC3.nes` tests the new behaviour (Sharp MMC3B/C, submapper 0), and `6-MMC3_alt.nes` the alt behaviour (MMC3A and NEC, submapper 4). This was verified from the strings in the ROMs.
- **Frame counter in CPU cycles:** 7457 / 14913 / 22371 / 29829 / 37281, matching the wiki's "additional delay of one CPU cycle".
- **Test status signature:** `$DE $B0 $61`, read from the ROM bytes. The readme's `$G1` is a typo.

Small wording fixes are listed in the build ledger for the final review.
