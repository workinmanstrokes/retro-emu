# NES hardware notes

These notes explain how the Nintendo Entertainment System (NES / Famicom)
works, in plain English, for someone who wants to understand the machine while
the emulator is built. Each note also records the precise facts, timings and
quirks the emulator code relies on, with a link to where each fact came from.
When code uses a fact, its `// src:` comment points back to the same link.

Primary sources: the [NESdev wiki](https://www.nesdev.org/wiki/Nesdev_Wiki)
(pages fetched as raw wikitext), the cycle tables in
[6502_cpu.txt](https://www.nesdev.org/6502_cpu.txt), and the readmes of the
public test ROMs in `christopherpow/nes-test-roms` (pinned at commit
`95d8f621ae55cee0d09b91519a8989ae0e64753b`, listed in `tests/roms/SOURCES.md`).
All timings here are **NTSC**; PAL/Dendy numbers are mentioned only where a
source gives them next to the NTSC value. The review record is in `REVIEW.md`
(added after the independent review of these notes).

## 1. The machine in one picture

```
                     +--------------------------------------------------+
                     |                    NES console                   |
                     |                                                  |
  controllers        |   +---------------------+   2 KB CPU RAM         |
  $4016/$4017 ------>|-->|  2A03 (CPU + APU)   |<->  $0000-$07FF        |
   (controllers.md)  |   |  6502 core @1.79MHz |                        |
                     |   |  5 sound channels   |   +-----------------+  |
  audio out <--------|<--|  OAM DMA, DMC DMA   |   | Cartridge       |  |
   (apu.md)          |   +----------+----------+   | PRG-ROM $8000+  |  |
                     |      CPU bus |  ^ NMI       | PRG-RAM $6000+  |  |
                     |              v  |           | mapper chip     |  |
                     |   +----------+--+-------+   |  CHR-ROM/RAM    |  |
  video out <--------|<--|  2C02 PPU           |<->|  (PPU bus)      |  |
   (ppu.md)          |   |  picture, 3 dots per |   +-----------------+  |
                     |   |  CPU cycle          |                        |
                     |   |  2 KB VRAM, 256 B   |                        |
                     |   |  OAM, 32 B palette  |                        |
                     |   +---------------------+                        |
                     +--------------------------------------------------+
```

- The **CPU** runs program code. It reads and writes the CPU address space
  (`memory-map.md`): RAM, the PPU and APU registers, and the cartridge.
- The **PPU** draws the picture, 3 pixel-clocks ("dots") per CPU cycle. It has its
  own address space (`memory-map.md`) that mostly lives on the cartridge.
- The **APU** makes sound from five channels; it sits inside the CPU chip.
- The **cartridge** supplies the program, the graphics tiles, and (via a
  **mapper**) the bank-switching that lets small address spaces reach big ROMs.
- Everything is driven by one master clock (21.477272 MHz NTSC): CPU = master/12,
  PPU dot = master/4. In emulator terms: run the CPU, and for every CPU cycle run
  the PPU for 3 dots and the APU for half an APU cycle.

## 2. Reading order

1. `README.md` (this file): the map and the glossary.
2. `memory-map.md`: what lives at which address, mirrors, DMA.
3. `cpu-6502.md`: the processor, flags, addressing, interrupts, unofficial opcodes.
4. `ppu.md`: registers, scrolling (v/t/x/w), frame timing, sprites, palettes;
   `ppu-nmi-timing.md`: the expected results of the vblank/NMI timing tests.
5. `controllers.md`: the shortest note, the joypad protocol.
6. `cartridges-mappers.md`: the file header, then NROM, UxROM, CNROM, MMC1, MMC3.
7. `apu.md`: the five sound channels, frame counter, mixer.

Which tasks use which note:

| Component | Notes | Test ROMs (from `tests/roms/cache`) |
|---|---|---|
| CPU | `cpu-6502.md`, `memory-map.md` | nestest, instr_test-v5, instr_timing, cpu_interrupts_v2 |
| PPU | `ppu.md`, `memory-map.md` | ppu_vbl_nmi, sprite_hit_tests, sprite_overflow_tests |
| APU | `apu.md` | apu_test |
| Mappers | `cartridges-mappers.md` | mmc3_test_2 |
| Input | `controllers.md` | (manual) |

## 3. Frame at a glance (NTSC)

```
one frame  = 262 scanlines x 341 dots = 89342 dots   (one dot fewer on odd frames with rendering on)
           = 29780.5 CPU cycles  ~ 60.0988 frames per second

scanline 0..239   visible picture
scanline 240      idle
scanline 241      vblank flag set at dot 1; NMI to the CPU if enabled   <-- game logic runs here
scanline 242..260 rest of vblank (CPU may update VRAM / OAM safely)
scanline 261      pre-render: flags cleared, scroll registers reloaded
```

See `ppu.md` section 3 for the per-dot detail.

## 4. Conventions in these notes

- `$` marks hexadecimal. `$4016` is CPU address 0x4016.
- "Read" cycle / "write" cycle: every CPU cycle does exactly one of them.
- A **dot** is one PPU clock. A **CPU cycle** is 3 dots. An **APU cycle** is 2
  CPU cycles.
- Where sources disagree or a fact is unconfirmed, the note says so ("Open
  question" or "Source disagreement").
- Statements marked "recommendation" or "project requirement" are design
  advice, not hardware facts.

## 5. Glossary

| Term | Meaning |
|---|---|
| 2A03 | The NTSC CPU chip: 6502 core plus APU and DMA units. |
| 2C02 | The NTSC PPU chip. |
| A12 | Bit 12 of the PPU address bus. The MMC3 watches it to count scanlines. |
| Accumulator (A) | The CPU's main register for arithmetic. |
| APU | Audio Processing Unit, the sound hardware inside the 2A03. |
| Attribute table | 64 bytes per nametable choosing which palette each 2x2-tile block uses. |
| B flag | A bit that exists only in the status byte pushed to the stack; tells BRK/PHP apart from IRQ/NMI. |
| Bank switching | Swapping which chunk of a big ROM is visible in a small window. |
| Bus conflict | Two chips driving the data bus at once; the ROM and the CPU both "speak", and the mapper sees the AND of them. |
| Backdrop colour | Palette entry `$3F00`, shown wherever nothing opaque is drawn. |
| CHR | "Character": the tile graphics data, in CHR-ROM or CHR-RAM. |
| CIRAM | The console's 2 KB of VRAM used for nametables. |
| Coarse X/Y, fine X/Y | Scroll position split into tile units (coarse) and pixels within a tile (fine). |
| DMC | The sample-playing (delta modulation) audio channel. |
| DMA | Direct memory access: a hardware unit copies data and halts the CPU while it does. |
| Dot | One PPU clock; one pixel time. |
| Dummy read/write | A bus access whose value is discarded but whose side effects still happen. |
| Envelope | Volume curve generator of the pulse and noise channels. |
| Frame counter | APU timer that ticks envelopes, sweeps and length counters; can raise IRQ. |
| iNES / NES 2.0 | The `.nes` file header formats. |
| IRQ | Interrupt request: maskable, level-triggered, used by the APU and mappers. |
| LFSR | Linear-feedback shift register; the noise channel's random-bit generator. |
| Mapper | Cartridge logic that switches ROM banks (and sometimes counts scanlines). |
| Mirroring | The same memory appearing at several addresses; also how nametables share VRAM. |
| NMI | Non-maskable interrupt, fired by the PPU at the start of vblank. |
| Nametable | 32 x 30 grid of tile numbers describing a background screen (960 bytes). |
| OAM | Object Attribute Memory: 256 bytes describing 64 sprites. |
| Open bus | Reading an address no device answers; you get the last value on the data bus. |
| Pattern table | 4 KB of tile images (256 tiles x 16 bytes); two tables per cartridge. |
| PRG | Program memory: PRG-ROM (code/data) and PRG-RAM (work or battery save). |
| PPU | Picture Processing Unit. |
| RMW | Read-modify-write instruction (INC, ASL ...): reads, writes the old value, then the new one. |
| Scanline | One row of the picture: 341 dots. |
| Sprite 0 hit | PPU flag set when the first sprite overlaps an opaque background pixel; used for mid-frame timing. |
| Sprite overflow | PPU flag meant to signal more than 8 sprites on a line; implemented with a bug. |
| Strobe | The write to `$4016` that tells the controller to latch its buttons. |
| Sweep | Pulse-channel unit that slides pitch up or down. |
| v, t, x, w | The PPU's internal current address, temporary address, fine-X and write-toggle registers. |
| Vblank | Time between frames when the PPU is not drawing (scanlines 241-260). |

## 6. Where facts live (quick index)

| I need ... | Go to |
|---|---|
| B flag and push values | `cpu-6502.md` section 2 |
| Interrupt cycles, hijacking, CLI delay | `cpu-6502.md` section 5 |
| Unofficial opcodes nestest uses | `cpu-6502.md` section 6 |
| RAM/PPU register mirrors, vectors | `memory-map.md` sections 1 and 3 |
| OAM DMA 513/514 cycles | `memory-map.md` section 4 |
| Loopy v/t/x/w | `ppu.md` section 2 |
| Odd-frame skip, vblank/NMI to the dot | `ppu.md` sections 3-4 |
| Sprite overflow bug, sprite 0 hit | `ppu.md` section 5 |
| Palette mirroring | `ppu.md` section 8 |
| Frame counter and IRQ | `apu.md` section 2 |
| Mixer formulas | `apu.md` section 8 |
| iNES / NES 2.0 header | `cartridges-mappers.md` sections 1-2 |
| MMC3 scanline IRQ | `cartridges-mappers.md` section 8 |
| `$4016/$4017` protocol | `controllers.md` |

## 7. Playtest baselines (Task 13)

`tests/e2e/playtest.spec.ts` plays three freely licensed homebrew games (listed with URL, checksum and licence in
`tests/roms/SOURCES.md`) for 60 s each at 412x915 with touch: 20 s idle, 20 s random taps, 20 s scripted input.
It checks for page and console errors, JS heap growth under 20 MB, and that a save state taken at 30 s loads back to
identical RAM, OAM and cartridge RAM (the test first asserts that play really changed the state between the save and the load).

**Stall gate (ruling R9).** The hard gate is the emulator's own work per animation tick, under 100 ms. The longest gap
between animation frames is always measured and printed, but asserted (under 100 ms) only in strict mode, because it also
depends on the browser and the PC. Run strict mode on a quiet machine or in CI:
`PLAYTEST_STRICT=1 npx playwright test tests/e2e/playtest.spec.ts` (PowerShell: `$env:PLAYTEST_STRICT='1'` first). The logic
is in `tests/playtest/gates.ts` with unit tests. `PLAYTEST_NOOP_LOAD=1` makes `loadState` a no-op and must make the test fail.

**Recorded sessions.** The Ruflo MCP (`ruflo-browser` `browser-record`) was not usable from the session that wrote
this (its daemon could not create its state folder), so each playtest is saved as a Playwright trace instead, as the
baseline for later screenshot diffs: `test-results/recordings/runner.zip`, `thwaite.zip` and `rhde.zip`
(git-ignored, so they live on the machine that ran the test). Regenerate them with
`npm run fetch-roms && PLAYTEST_RECORD=1 npx playwright test tests/e2e/playtest.spec.ts` (a recording run asserts no stall: the trace capture itself stalls the page,
and it adds stalls), and view one with
`npx playwright show-trace test-results/recordings/runner.zip`. No ruflo-browser session ids exist.
