# Cartridges, ROM files and mappers

A game cartridge is a small circuit board holding the program ROM (PRG), the
graphics memory (CHR, ROM or RAM), sometimes extra RAM, and often a **mapper**:
logic that swaps which part of a big ROM is visible. Emulators load a `.nes`
file and have to rebuild that board in software. This note covers the file
header and the first five boards the project supports.

## 1. The iNES file format

Layout of a `.nes` file, in order: 16-byte header, optional 512-byte trainer,
PRG-ROM (units of 16 KB), CHR-ROM (units of 8 KB), then optional extras that
we ignore. Source: [INES, iNES file format](https://www.nesdev.org/wiki/INES#iNES_file_format).

```
byte  0-3   "NES" + $1A   (4E 45 53 1A)
byte  4     PRG-ROM size, 16 KB units
byte  5     CHR-ROM size, 8 KB units   (0 means the board uses CHR-RAM)
byte  6     Flags 6
byte  7     Flags 7
byte  8     PRG-RAM size, 8 KB units (0 implies 8 KB for compatibility)  [rare]
byte  9     TV system bit 0 (0 NTSC, 1 PAL)                               [rare]
byte 10     TV system / PRG-RAM presence / bus conflicts                  [unofficial, rare]
byte 11-15  padding (should be 0)
```

Flags 6 (`NNNN FTBM`):

| Bit | Meaning |
|---|---|
| 0 (M) | Nametable arrangement: 0 = vertical arrangement ("horizontal mirroring" in `memory-map.md` wording: stacked screens), 1 = horizontal arrangement ("vertical mirroring": side-by-side). Ignored by mappers that control mirroring themselves |
| 1 (B) | Battery-backed RAM (or other persistent memory) at `$6000-$7FFF` |
| 2 (T) | 512-byte trainer present, between header and PRG data (load it at `$7000`) |
| 3 (F) | Alternative nametable layout: four-screen on boards that support it (`MMC3` boards for Rad Racer 2, mapper 206) |
| 7-4 | Low nibble of the mapper number |

Flags 7 (`NNNN 10TT` in NES 2.0): bit 0 Vs. System, bit 1 PlayChoice-10, bits
3-2 `10` mean "NES 2.0 header", bits 7-4 high nibble of the mapper number.
Mapper number = `(flags7 & 0xF0) | (flags6 >> 4)` for iNES.

Source for the table: [INES, Flags 6 / Flags 7](https://www.nesdev.org/wiki/INES#Flags_6).

Header rules (the first bullet is from the same page; the next two are this
project's requirements):

- Detection order: if `byte7 & 0x0C == 0x08` it is NES 2.0; if `== 0x00` and
  bytes 12-15 are all zero it is plain iNES; otherwise it is an old/dirty
  header. Old tools wrote text such as "DiskDude!" in bytes 7-15, which would
  corrupt the mapper's high nibble. If the last four header bytes are non-zero
  and the header is not NES 2.0, mask off the upper nibble of the mapper
  number or refuse the file.
- The reader should compute the expected file size
  (`16 + trainer + prg + chr`) and reject a file that is too short.
- Error messages must name the problem, e.g. "Mapper 9 isn't supported yet".
  (Project requirement from the plan's review focus.)

### CHR-RAM

When the CHR-ROM size is 0, the board has 8 KB of CHR-RAM that the game fills
with tile data. It behaves like CHR-ROM that happens to be writable. In plain
iNES this 8 KB is assumed; NES 2.0 states it explicitly (below). Source:
[INES, header table](https://www.nesdev.org/wiki/INES#iNES_file_format) and
[NES 2.0, CHR-(NV)RAM](https://www.nesdev.org/wiki/NES_2.0#CHR-(NV)RAM).

## 2. NES 2.0 header (what changes)

Same signature; detection is `(byte7 & 0x0C) == 0x08`. Source:
[NES 2.0, Identification](https://www.nesdev.org/wiki/NES_2.0#Identification).

| Byte | NES 2.0 meaning |
|---|---|
| 4 | PRG-ROM size, low 8 bits |
| 5 | CHR-ROM size, low 8 bits |
| 6 | Flags 6, as iNES (low mapper nibble in bits 7-4) |
| 7 | `NNNN 10TT`: console type in TT (0 NES/Famicom, 1 Vs., 2 PlayChoice-10, 3 extended), mapper bits 7-4 in the high nibble |
| 8 | `SSSS NNNN`: low nibble = mapper bits 11-8, **high nibble = submapper** |
| 9 | `CCCC PPPP`: PRG-ROM size bits 11-8 (low nibble), CHR-ROM size bits 11-8 (high nibble) |
| 10 | `pppp PPPP`: PRG-RAM (volatile) shift count in low nibble, PRG-NVRAM/EEPROM (battery) shift count in high nibble |
| 11 | `cccc CCCC`: CHR-RAM shift count (low), CHR-NVRAM shift count (high) |
| 12 | `.... ..VV`: CPU/PPU timing: 0 = NTSC (2C02), 1 = PAL, 2 = multi-region, 3 = Dendy |
| 13 | Vs. System PPU/hardware type, or extended console type |
| 14 | number of miscellaneous ROM areas |
| 15 | default expansion device |

Rules:

- **RAM size** = `64 << shift` bytes if the shift count is non-zero, else none.
  Shift 7 gives 8 KB, shift 9 gives 32 KB. Battery-backed is the high nibble;
  if it is non-zero, header bit "battery" (byte 6 bit 1) must be set.
- **ROM size**: with the MSB nibble `$0-$E`, the size is
  `((msb << 8) | lsb)` units (PRG 16 KB, CHR 8 KB). If the MSB nibble is `$F`
  the size uses exponent-multiplier notation `2^E * (MM*2 + 1)` bytes, where
  the LSB byte is `EEEE EEMM`. This project can reject that form with a clear
  message unless a test ROM needs it.
- A NES 2.0 header with no CHR-ROM does **not** imply 8 KB CHR-RAM: it must be
  stated in byte 11.
- Mapper number = bytes 6 (bits 7-4), 7 (bits 7-4), 8 (bits 3-0), giving 12
  bits. Submapper picks between variants of the same board (e.g. whether
  there are bus conflicts).
- Source for all of the above: [NES 2.0](https://www.nesdev.org/wiki/NES_2.0)
  (sections Header, PRG-ROM Area, PRG-(NV)RAM/EEPROM, CHR-(NV)RAM,
  CPU/PPU Timing).

## 3. Mapper basics

- **Registers** are written by the CPU at `$8000-$FFFF`. Most mappers decode
  only a few address bits, so a register appears mirrored many times.
- **Banks** are fixed-size windows into PRG or CHR. A bank number larger than the
  number of banks wraps (modulo); "banks past the end show as mirrors of
  earlier ones". Source: [Mirroring, Memory Mirroring](https://www.nesdev.org/wiki/Mirroring#Memory_Mirroring).
- The mapper also sees the PPU bus: it supplies CHR-ROM/RAM and decides
  nametable mirroring (`memory-map.md` section 3).
- Boards that let the ROM drive the data bus during CPU writes have **bus
  conflicts** (AND of CPU value and ROM byte); see below.
- The iNES mapper grid with every number is at [Mapper](https://www.nesdev.org/wiki/Mapper);
  we implement 0, 1, 2, 3, 4.

| iNES # | Board family | PRG window | CHR | Bus conflicts | Mirroring |
|---|---|---|---|---|---|
| 0 | NROM | fixed 16/32 KB | fixed 8 KB | n/a (no registers) | fixed (header) |
| 1 | MMC1 (SxROM) | 16 KB x2 or 32 KB | 4 KB x2 or 8 KB | no | mapper-controlled |
| 2 | UxROM | 16 KB switch + 16 KB fixed | 8 KB (RAM usually) | yes (AND) | fixed (header) |
| 3 | CNROM | fixed 32 KB | 8 KB switch | yes (AND) | fixed (header) |
| 4 | MMC3 (TxROM) | 8 KB x4 | 2 KB x2 + 1 KB x4 | no | mapper-controlled |

Sources: [NROM](https://www.nesdev.org/wiki/NROM), [MMC1](https://www.nesdev.org/wiki/MMC1),
[UxROM](https://www.nesdev.org/wiki/UxROM), [CNROM](https://www.nesdev.org/wiki/CNROM),
[MMC3](https://www.nesdev.org/wiki/MMC3).

## 4. Mapper 0: NROM

No registers, nothing switches. Source: [NROM](https://www.nesdev.org/wiki/NROM).

- CPU `$8000-$BFFF`: first 16 KB of PRG; CPU `$C000-$FFFF`: last 16 KB.
  With only 16 KB of PRG (NROM-128) the same 16 KB shows at both (mirror).
- PPU `$0000-$1FFF`: the 8 KB CHR (ROM or RAM).
- Nametable arrangement from header bit 0.
- Family BASIC boards have 2-4 KB PRG-RAM at `$6000`; ignore unless the header
  asks for RAM.

## 5. Mapper 2: UxROM (UNROM / UOROM)

Source: [UxROM](https://www.nesdev.org/wiki/UxROM).

- CPU `$8000-$BFFF`: 16 KB switchable bank. CPU `$C000-$FFFF`: 16 KB fixed to the
  **last** bank.
- Write any value to `$8000-$FFFF`: low 4 bits (UOROM; UNROM uses 3) select the
  bank for `$8000-$BFFF`. Emulators usually treat it as a full 8-bit bank
  number.
- CHR is normally 8 KB of CHR-RAM. Mirroring fixed by the header.
- **Bus conflicts**: original boards AND the written value with the ROM byte at
  the written address, and games work around that. The NES 2.0 submapper tells
  you (submapper 1: none; 2: AND-type; 0: unknown). A simple emulator can omit
  conflicts, as the wiki says some do.

## 6. Mapper 3: CNROM

Source: [CNROM](https://www.nesdev.org/wiki/CNROM).

- CPU `$8000-$FFFF`: 16 or 32 KB PRG, **unbanked** (16 KB mirrors like NROM).
- PPU `$0000-$1FFF`: 8 KB window into CHR-ROM; the low 2 bits of a write to
  `$8000-$FFFF` pick one of up to four 8 KB banks.
- AND-type bus conflicts on the original board (submapper 2; submapper 1 =
  none). Submapper 0 means unknown.
- Mirroring fixed by the header.
- Mapper 185 reuses the board with copy-protection CHR disabling; not needed.

## 7. Mapper 1: MMC1 (SxROM)

Source: [MMC1](https://www.nesdev.org/wiki/MMC1).

### The serial interface

All writes to `$8000-$FFFF` feed a 5-bit **shift register**:

```
write with bit 7 set      -> clear the shift register, Control |= $0C
write with bit 7 clear    -> shift bit 0 into the register (LSB first)
5th write                 -> copy {bit0, 4 stored bits} into the internal register
                             selected by address bits 14-13 of THAT write, then clear
```

- Address bits 14-13 of the **fifth** write pick the register:
  `$8000-$9FFF` Control, `$A000-$BFFF` CHR bank 0, `$C000-$DFFF` CHR bank 1,
  `$E000-$FFFF` PRG bank.
- **Consecutive-cycle writes**: when the mapper is written on two adjacent CPU
  cycles it ignores every write after the first. This happens with
  read-modify-write instructions (which write the old value then the new one on
  the next cycle). The bit 7 reset is never ignored. Bill & Ted's Excellent
  Adventure relies on that. Needs the CPU to expose per-cycle writes (see the
  RMW dummy write in `cpu-6502.md` section 4).
- Power-up state: the wiki says tests found MMC1 reliably starts with the
  last bank fixed at `$C000` (bank mode 3), but that is not certain; set
  `Control = $0C` on power-on/reset.

### Registers

```
Control ($8000-$9FFF)   4 3 2 1 0
                        C P P M M
   MM: mirroring   0 = one-screen A, 1 = one-screen B, 2 = vertical mirroring
                   (side-by-side, PPU A10), 3 = horizontal mirroring (stacked, PPU A11)
   PP: PRG mode    0,1 = switch 32 KB at $8000 (ignore low bank bit)
                   2   = fix first bank at $8000, switch 16 KB at $C000
                   3   = fix last bank at $C000, switch 16 KB at $8000
   C : CHR mode    0 = one 8 KB bank, 1 = two 4 KB banks

CHR bank 0 ($A000-$BFFF)  5 bits: 4 KB bank at PPU $0000 (8 KB mode: low bit ignored)
CHR bank 1 ($C000-$DFFF)  5 bits: 4 KB bank at PPU $1000 (ignored in 8 KB mode)
PRG bank   ($E000-$FFFF)  bits 3-0: 16 KB bank (low bit ignored in 32 KB mode)
                          bit 4: MMC1B: 1 disables PRG-RAM at $6000; MMC1A: A17 control
```

Notes:

- 8 KB CHR (RAM or ROM) just uses the low bit of the bank number.
- 512 KB (SUROM, SXROM) boards reuse CHR bank bit 4 as PRG A18/RAM select:
  not needed for the first game set.
- PRG-RAM at `$6000-$7FFF`, usually 8 KB, battery-backed in many games (Zelda).
- Mirroring terms: see the naming trap in `memory-map.md` section 3. The wiki's
  Control table says value 2 is the "horizontal arrangement ('vertical
  mirroring')" and value 3 the "vertical arrangement ('horizontal mirroring')".

## 8. Mapper 4: MMC3 (TxROM)

Source: [MMC3](https://www.nesdev.org/wiki/MMC3).

Registers come in even/odd pairs, decoded by address bits 14-13 and bit 0.

| Address range | Even (`$xxx0`) | Odd (`$xxx1`) |
|---|---|---|
| `$8000-$9FFF` | Bank select | Bank data |
| `$A000-$BFFF` | Nametable arrangement | PRG-RAM protect |
| `$C000-$DFFF` | IRQ latch (reload value) | IRQ reload (clear counter) |
| `$E000-$FFFF` | IRQ disable + acknowledge | IRQ enable |

### Banking

```
Bank select ($8000, even):   7 6 5 . . 2 1 0
                             C P M     R R R
   RRR  which register the next Bank data write updates (R0..R7)
   P    PRG mode (bit 6)
   C    CHR A12 inversion (bit 7)

Bank data ($8001, odd): writes the value into register R[RRR]
   R0: 2 KB CHR at $0000-$07FF (or $1000-$17FF if C=1)   low bit ignored
   R1: 2 KB CHR at $0800-$0FFF (or $1800-$1FFF)         low bit ignored
   R2..R5: 1 KB CHR at $1000, $1400, $1800, $1C00 (or $0000, $0400, $0800, $0C00 if C=1)
   R6: 8 KB PRG at $8000 (P=0) or $C000 (P=1)           top 2 bits ignored
   R7: 8 KB PRG at $A000                                top 2 bits ignored
```

PRG layout:

| CPU | P = 0 | P = 1 |
|---|---|---|
| `$8000-$9FFF` | R6 | second-last bank |
| `$A000-$BFFF` | R7 | R7 |
| `$C000-$DFFF` | second-last bank | R6 |
| `$E000-$FFFF` | last bank | last bank |

CHR layout (what is in PPU space):

| PPU | C = 0 | C = 1 |
|---|---|---|
| `$0000-$07FF` | R0 (2 KB) | R2, R3 (1 KB each) |
| `$0800-$0FFF` | R1 (2 KB) | R4, R5 |
| `$1000-$17FF` | R2, R3 | R0 |
| `$1800-$1FFF` | R4, R5 | R1 |

- Mirroring (`$A000`, even), bit 0: 0 = PPU A10 drives VRAM A10, which is
  **vertical mirroring** (side-by-side layout, the wiki's "horizontal (A10)"
  arrangement); 1 = PPU A11 drives VRAM A10, **horizontal mirroring** (stacked
  layout, the wiki's "vertical (A11)"). No effect on four-screen carts. This
  matches the MMC1 Control encoding in section 7.
- PRG-RAM protect `$A001`: bit 7 enables RAM, bit 6 write-protects. Many emulators
  ignore it because the MMC6 chip uses the same address differently.
- At power-on R6, R7 and the bank select are unspecified, so the reset vector
  must point into `$E000-$FFFF` and code sets them up. (Our emulator should
  still start with R6 = 0, R7 = 1, mode 0: an implementation choice, not a
  wiki statement.)

### The scanline counter and IRQ

How it works (all from the same page, "IRQ Specifics"):

- The MMC3 watches PPU address line **A12**. A12 rises once per scanline when
  the background uses pattern table `$0000` and sprites use `$1000`, because
  sprite fetches (dots 257-320) read `$1xxx` while background fetches read
  `$0xxx`. Each rising edge of the *filtered* A12 clocks the counter. The
  filter requires A12 to have been low for several CPU cycles (the wiki says
  three falling edges of M2, i.e. about 3 CPU cycles) before a rise counts, so
  quick toggles inside a fetch do not count.
- Typical timing: with 8x8 sprites, BG at `$0000` and sprites at `$1000`, the
  clock happens around **dot 260** of each visible scanline (and also on the
  pre-render line). With BG at `$1000` and sprites at `$0000` the clock
  happens around dot 324 of the previous line, and on the 2C02 the odd-frame
  skipped dot can make the first line count twice (visible in Wario's Woods).
- 8x16 sprites: A12 must be tracked per fetch; the count depends on which sprites
  are on the line (empty slots fetch tile `$FF`, `$1FE0`, which also raises
  A12).
- The counter can be clocked by anything that makes A12 rise, including writes
  to `$2006` while rendering is off (the mmc3 tests use that).

Counter logic on each filtered A12 rising edge ("clock"):

```
if (counter == 0 || reloadFlag)  { counter = latch; reloadFlag = false }
else                              counter--

NEW behaviour (Sharp MMC3B/C; mapper 4 submapper 0):
    if (counter == 0 && irqEnabled) raise IRQ
ALT behaviour (Sharp MMC3A, all NEC; submapper 4):
    raise IRQ only if the counter just changed to 0 from a non-zero value
    (a pending $C001 reload counts as "was non-zero"); a reload that loads 0
    does not retrigger
```

- `$C000` = latch value. The number of scanlines between IRQs is latch + 1.
- `$C001` = clear the counter and request a reload at the next clock (no IRQ is
  raised by the write itself, per the readme).
- `$E000` = disable IRQs **and acknowledge** a pending one. The counter keeps
  running. `$E001` = enable.
- Latch = 0: with NEW behaviour every clock reloads 0 and fires an IRQ every
  scanline; with ALT behaviour only one IRQ fires.
- The IRQ line stays asserted until acknowledged with `$E000`.
- Revision differences summary (wiki "IRQ Specifics" and mmc3_test_2 readme):
  Crystalis' MMC3 (the readme's "revision A") follows the old kevtris document;
  Super Mario Bros. 3 and Mega Man 3 (the readme's "revision B") treat
  `$C000 = 0` like any other value: reload every time it reaches 0, and set
  the IRQ flag if the counter is 0 after the clock and IRQs are enabled. The
  wiki maps these to submappers (new = 0, alt = 4) and says there are
  further quirks ($C001 glitches) we do not implement.

Test ROMs (`mmc3_test_2`): 1-clocking, 2-details, 3-A12_clocking,
4-scanline_timing, 5-MMC3, 6-MMC3_alt. The readme says the last two test the
behaviour that differs between chip revisions; from the file names, 5-MMC3 is
the new behaviour and 6-MMC3_alt the old/alternate (inferred, verify against
what each ROM reports).

## 9. Battery saves

Header flags 6 bit 1 (or NES 2.0 NVRAM size) marks battery-backed PRG-RAM at
`$6000-$7FFF`. The project persists that RAM on `visibilitychange` to hidden
and `pagehide` (plan review focus 5). Source for the bit: [INES, Flags 6](https://www.nesdev.org/wiki/INES#Flags_6).
