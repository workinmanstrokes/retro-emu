# PPU vblank and NMI timing tests: expected results

Companion to `ppu.md` section 4. These are the gate tests of `ppu_vbl_nmi`
(blargg) for NMI timing. Source for every table: the readme of
`ppu_vbl_nmi` at commit 95d8f621ae55cee0d09b91519a8989ae0e64753b
([readme](https://github.com/christopherpow/nes-test-roms/blob/95d8f621ae55cee0d09b91519a8989ae0e64753b/ppu_vbl_nmi/readme.txt)),
plus the rule from [NMI, Operation](https://www.nesdev.org/wiki/NMI#Operation)
and [PPU frame timing, VBL Flag Timing](https://www.nesdev.org/wiki/PPU_frame_timing#VBL_Flag_Timing).
In every test the row number is how many PPU clocks later (than the previous
row) the CPU action happens, one PPU clock per row.

## The rule these tests imply

- The PPU's /NMI output is low exactly when `vblank_flag AND NMI_output`.
  The CPU reacts to the high-to-low **edge** (see `cpu-6502.md` section 5), so an
  NMI happens only if that edge exists at a point the CPU polls.
- Setting the flag (scanline 241, dot 1) creates the edge if NMI_output is
  already 1. Enabling NMI_output while the flag is set creates it too.
  Clearing the flag (pre-render dot 1) or disabling NMI_output removes the line
  before any edge if it happens early enough.
- Because the CPU polls only at instruction ends (second-to-last cycle), the
  tests find the boundaries by moving one PPU clock at a time.

## 05-nmi_timing (which instruction the NMI follows)

The test runs one PPU clock later each row and prints after which instruction
of a fixed sequence the NMI was taken (a smaller number means the NMI arrived
earlier in the sequence):

```
row 00 4   row 01 4   row 02 4
row 03 3   row 04 3   row 05 3   row 06 3   row 07 3   row 08 3
row 09 2
```

The readme gives only the numbers (no further explanation): the printed count
changes between rows 02/03 and 08/09. Treat these rows as the target for the
CPU polling point plus the PPU's NMI-line timing; the exact instruction
sequence is in the test's source, which we do not have in the repo.

## 07-nmi_on_timing (enable NMI near the flag clear)

NMI is enabled one PPU clock later on each row near the time the vblank flag
is cleared. Printed: did an NMI occur?

```
00 N   01 N   02 N   03 N   04 N      (enabled just before the flag clears: NMI occurs)
05 -   06 -   07 -   08 -             (enabled after it clears: no NMI)
```

So enabling NMI on rows 00-04 still sees flag=1 and raises the line; from row
05 on the flag is already 0.

## 08-nmi_off_timing (disable NMI near the flag set)

NMI is disabled one PPU clock later on each row near the time the vblank flag
is set. Printed: did an NMI occur?

```
03 -   04 -   05 -   06 -             (disabled within the window: no NMI)
07 N   08 N   09 N   0A N   0B N   0C N   (disabled later: the NMI already happened)
```

The table starts at row 03 in the readme. Disabling `NMI_output` within the
window before the CPU takes the interrupt cancels it; disabling afterwards is
too late.

## Related rows already in `ppu.md`

`02-vbl_set_time`, `03-vbl_clear_time`, `06-suppression` and `04-nmi_control`
are covered in `ppu.md` section 4.
