# The PPU (Ricoh 2C02): picture processing

The PPU draws the screen. It reads tiles from the cartridge's pattern tables,
reads the layout from nametables, picks colours from palette RAM, and mixes in
up to 64 sprites. The CPU talks to it through eight registers and one DMA port.
This is the most timing-sensitive chip in the console, so this note is long.
Memory layout is in `memory-map.md`; the CPU side of NMI is in `cpu-6502.md`.

Source for the basics: [PPU registers](https://www.nesdev.org/wiki/PPU_registers),
[PPU rendering](https://www.nesdev.org/wiki/PPU_rendering).

## 1. The registers (CPU `$2000-$2007`, mirrored every 8 bytes up to `$3FFF`)

| Address | Name | R/W | Bits |
|---|---|---|---|
| `$2000` | PPUCTRL | W | `VPHB SINN` |
| `$2001` | PPUMASK | W | `BGRs bMmG` |
| `$2002` | PPUSTATUS | R | `VSO. ....` |
| `$2003` | OAMADDR | W | address into OAM |
| `$2004` | OAMDATA | R/W | OAM byte |
| `$2005` | PPUSCROLL | W x2 | X then Y scroll |
| `$2006` | PPUADDR | W x2 | high then low VRAM address |
| `$2007` | PPUDATA | R/W | VRAM byte |
| `$4014` | OAMDMA | W | page to copy to OAM |

Source: [PPU registers, Summary](https://www.nesdev.org/wiki/PPU_registers#Summary).

### PPUCTRL `$2000`

```
 V P H B S I N N
 | | | | | | +-+-- base nametable (0=$2000, 1=$2400, 2=$2800, 3=$2C00)
 | | | | | +------ VRAM increment per $2007 access (0: +1, 1: +32)
 | | | | +-------- sprite pattern table for 8x8 sprites (0=$0000, 1=$1000)
 | | | +---------- background pattern table (0=$0000, 1=$1000)
 | | +------------ sprite size (0: 8x8, 1: 8x16)
 | +-------------- master/slave (leave 0; 1 can damage hardware)
 +---------------- NMI enable at start of vblank
```

Source: [PPU registers, PPUCTRL](https://www.nesdev.org/wiki/PPU_registers#PPUCTRL_-_Miscellaneous_settings_($2000_write)).

### PPUMASK `$2001`

```
 B G R s b M m G
 | | | | | | | +-- greyscale
 | | | | | | +---- show background in leftmost 8 pixels
 | | | | | +------ show sprites in leftmost 8 pixels
 | | | | +-------- enable background
 | | | +---------- enable sprites
 | | +------------ emphasize red (green on PAL)
 | +-------------- emphasize green (red on PAL)
 +---------------- emphasize blue
```

"Rendering is enabled" means **either** bit 3 or bit 4 is set. Turning it
on/off takes effect about 3-4 dots after the write. Source:
[PPU registers, PPUMASK](https://www.nesdev.org/wiki/PPU_registers#PPUMASK_-_Rendering_settings_($2001_write)).

### PPUSTATUS `$2002` (read)

```
 V S O x x x x x
 | | | +++++-- unused: return the PPU's stale bus value (open bus)
 | | +-------- sprite overflow
 | +---------- sprite 0 hit
 +------------ vblank flag (cleared by the read itself)
```

- A read **clears the vblank flag** and **resets the write toggle w** (the
  shared first/second-write latch of `$2005/$2006`).
- Vblank, sprite 0 and overflow all clear at dot 1 of the pre-render scanline.
- Source: [PPU registers, PPUSTATUS](https://www.nesdev.org/wiki/PPU_registers#PPUSTATUS_-_Rendering_events_($2002_read)).

### PPU open bus / decaying latch

Every write to any PPU register, and every read of a readable one, fills an
8-bit internal latch. Reading a write-only register, or the unused bits of
`$2002`, returns the latch (it decays after a few ms on real hardware; emulate
the latch, not the decay). Source:
[PPU registers, MMIO registers](https://www.nesdev.org/wiki/PPU_registers#MMIO_registers).

### OAMADDR / OAMDATA

- `$2003` sets the OAM address; `$2004` reads/writes the byte there. A write
  increments the address; a read does not.
- During rendering OAMDATA writes do not change OAM (but do bump the address
  oddly), and OAMADDR is forced to 0 during dots 257-320 of each rendering
  scanline. For emulation, ignore writes while rendering. Source:
  [PPU registers, OAMADDR/OAMDATA](https://www.nesdev.org/wiki/PPU_registers#OAMADDR_-_Sprite_RAM_address_($2003_write)).
- `$4014` DMA cost is in `memory-map.md`.

### PPUDATA `$2007` and the read buffer

- After each access the VRAM address `v` increases by 1 or 32 (PPUCTRL bit 2).
- Reads are **delayed by one**: the PPU returns an internal buffer and then
  refills it from `v`. So after setting `$2006` you do one dummy read. Writes
  and rendering do not touch the buffer. Source:
  [PPU registers, The PPUDATA read buffer](https://www.nesdev.org/wiki/PPU_registers#The_PPUDATA_read_buffer).
- Palette reads (`$3F00-$3FFF`) return the palette value **immediately** (top
  2 bits from open bus), while the buffer is loaded from the ordinary PPU
  memory read "underneath" the palette at the same address. This is unreliable
  on some chips, so programs avoid it. Source: same page, "Reading palette RAM".
- Outside vblank with rendering on, `$2007` accesses corrupt scrolling (both
  coarse X and Y increment), so games only use it in vblank or forced blank.
  Source: [PPU scrolling, $2007 reads and writes](https://www.nesdev.org/wiki/PPU_scrolling#$2007_reads_and_writes).

### Power-up and reset

Writes to `$2000`, `$2001`, `$2005`, `$2006` are ignored until the PPU reaches
the pre-render line of the next frame, roughly 29658 CPU cycles (NTSC) after
power-up or reset. Source: [PPU registers, intro](https://www.nesdev.org/wiki/PPU_registers)
and [PPU power up state](https://www.nesdev.org/wiki/PPU_power_up_state).

## 2. The internal scroll registers: v, t, x, w

Four hidden registers drive both CPU access and drawing. Source:
[PPU scrolling, PPU internal registers](https://www.nesdev.org/wiki/PPU_scrolling#PPU_internal_registers).

| Reg | Size | Meaning |
|---|---|---|
| `v` | 15 bit | current VRAM address (also "where the picture is now") |
| `t` | 15 bit | temporary address (where the top-left tile will be) |
| `x` | 3 bit | fine X scroll (pixel within a tile) |
| `w` | 1 bit | write toggle shared by `$2005` and `$2006` |

Layout of `v` and `t` during rendering:

```
 14 13 12  11 10  9 8 7 6 5  4 3 2 1 0
  y  y  y   N  N  Y Y Y Y Y  X X X X X
  fine Y   nametable  coarse Y   coarse X
```

How each register access changes them (d = value written):

```
$2000 write:        t: ...GH.. ........ <- d: ......GH      (nametable bits)
$2002 read:         w <- 0
$2005 write 1 (w=0) t: ....... ...ABCDE <- d: ABCDE...      (coarse X)
                    x:              FGH <- d: .....FGH      (fine X)
                    w <- 1
$2005 write 2 (w=1) t: FGH..AB CDE..... <- d: ABCDEFGH      (fine Y, coarse Y)
                    w <- 0
$2006 write 1 (w=0) t: .CDEFGH ........ <- d: ..CDEFGH      (bits 14 forced to 0)
                    w <- 1
$2006 write 2 (w=1) t: ....... ABCDEFGH <- d: ABCDEFGH
                    v <- t   (all 15 bits)                 w <- 0
```

Source: [PPU scrolling, Register controls](https://www.nesdev.org/wiki/PPU_scrolling#Register_controls).

Notes:

- The `v <- t` copy after the second `$2006` write happens about 1 to 1.5 dots
  after the write (same page). Doing it immediately is fine except for
  mid-scanline raster tricks.
- Because `$2005`/`$2006` share `t` and `w`, programs write VRAM addresses
  first and set scroll last. Source: [PPU scrolling, Frequent pitfalls](https://www.nesdev.org/wiki/PPU_scrolling#Frequent_pitfalls).

### What the PPU does to `v` while drawing (if rendering is enabled)

| When | What |
|---|---|
| Dots 8, 16, ..., 256 of a scanline, and dots 328 and 336 | coarse X increment (below) |
| Dot 256 | Y increment (below) |
| Dot 257 | copy horizontal bits `t -> v` (`v: ....A.. ...BCDEF <- t`: nametable X + coarse X) |
| Dots 280-304 of the pre-render line | copy vertical bits `t -> v` (`v: GHIA.BC DEF.....`: fine Y, nametable Y, coarse Y) |

Source: [PPU scrolling, At dot 256 / 257 / 280 to 304 / 328](https://www.nesdev.org/wiki/PPU_scrolling#At_dot_256_of_each_scanline).

```
coarse X increment:                         Y increment:
if (v & 0x001F) == 31:                      if (v & 0x7000) != 0x7000: v += 0x1000
    v &= ~0x001F; v ^= 0x0400                else:
else: v += 1                                     v &= ~0x7000
                                                 y = (v & 0x03E0) >> 5
                                                 if y == 29: y = 0; v ^= 0x0800
                                                 elif y == 31: y = 0
                                                 else: y += 1
                                                 v = (v & ~0x03E0) | (y << 5)
```

Source: [PPU scrolling, Wrapping around](https://www.nesdev.org/wiki/PPU_scrolling#Wrapping_around).
Row 29 is the last tile row (rows 30-31 hold attribute data and are never
shown by normal scrolling; coarse Y values 30/31 read attributes as tiles).

Fetch addresses from `v`:

```
tile (nametable) address = 0x2000 | (v & 0x0FFF)
attribute address        = 0x23C0 | (v & 0x0C00) | ((v >> 4) & 0x38) | ((v >> 2) & 0x07)
pattern low byte         = (PPUCTRL.B ? 0x1000 : 0) + tile*16 + fineY      (high plane at +8)
```

Sources: [PPU scrolling, Tile and attribute fetching](https://www.nesdev.org/wiki/PPU_scrolling#Tile_and_attribute_fetching),
[PPU pattern tables, Addressing](https://www.nesdev.org/wiki/PPU_pattern_tables#Addressing).

Attribute byte: four 2-bit palette numbers for 2x2-tile blocks of a 4x4-tile
area: bits 1-0 top-left, 3-2 top-right, 5-4 bottom-left, 7-6 bottom-right.
Pick with `((coarseY & 2) << 1) | (coarseX & 2)` as the shift. Source:
[PPU attribute tables](https://www.nesdev.org/wiki/PPU_attribute_tables).

## 3. Frame timing

The PPU works in **dots** (PPU clocks). A scanline is 341 dots (0-340); a
frame is 262 scanlines. 3 dots per CPU cycle on NTSC.

```
scanline   0-239   visible: 256 pixels drawn, sprites evaluated
scanline   240     post-render: idle
scanline   241     VBLANK STARTS: vblank flag set at dot 1 (NMI fires here if enabled)
scanlines  241-260 vblank (20 lines): PPU memory is free for CPU access
scanline   261     pre-render ("-1"): flags cleared at dot 1; scroll reload at dots 280-304
```

Sources: [PPU rendering, Line-by-line timing](https://www.nesdev.org/wiki/PPU_rendering#Line-by-line_timing),
[PPU frame timing](https://www.nesdev.org/wiki/PPU_frame_timing),
[NMI, Operation](https://www.nesdev.org/wiki/NMI#Operation).

### What happens on each dot of a visible scanline

| Dots | Activity |
|---|---|
| 0 | idle |
| 1-256 | background fetches: 4 per tile, 2 dots each (nametable byte, attribute byte, pattern low, pattern high); pixels drawn; shifters reload on dots 9, 17, 25, ... |
| 1-64 | secondary OAM cleared to `$FF` (reads of `$2004` return `$FF`) |
| 65-256 | sprite evaluation for the **next** scanline |
| 257-320 | sprite fetches for the next line: 8 slots x 8 dots (2 garbage nametable fetches, pattern low, pattern high); OAMADDR forced to 0 |
| 321-336 | first two background tiles of the next scanline fetched |
| 337-340 | two throwaway nametable fetches (MMC5 counts these) |

Source: [PPU rendering, Visible scanlines](https://www.nesdev.org/wiki/PPU_rendering#Visible_scanlines_(0-239)).
At the start of a scanline the first two tiles are already in the shifters, so
the first tile fetched on the line is tile 3.

Sprite 0 hit acts as if the image starts at dot 2; the first pixel actually
leaves the PPU around dot 4 (pipeline delay). Same page.

Pre-render line (261): same fetches as a visible line (using `v` and whatever is
in secondary OAM); no pixels; no sprite evaluation. Flags clear at dot 1;
vertical bits copy at dots 280-304 if rendering is on. Same page.

### Odd frame skip

- The PPU toggles an even/odd flag every frame, rendering or not.
- With rendering **off**: every frame is 341 x 262 = 89342 dots.
- With rendering **on**: on odd frames the last dot of the pre-render line is
  skipped, by jumping from (dot 339, line 261) straight to (dot 0, line 0).
  Odd frames are therefore 89341 dots. Average frame = 29780.5 CPU cycles.
- Enabling rendering too late in the pre-render line cancels the skip.
- Sources: [PPU frame timing, Even/Odd Frames](https://www.nesdev.org/wiki/PPU_frame_timing#Even/Odd_Frames),
  [PPU rendering, Pre-render scanline](https://www.nesdev.org/wiki/PPU_rendering#Pre-render_scanline_(-1_or_261)).
  Tests: `ppu_vbl_nmi` 09-even_odd_frames (expected `00 01 01 02`) and
  10-even_odd_timing (see its readme).

## 4. Vblank flag and NMI, to the dot

Two one-bit states inside the PPU: `vblank_flag` and `NMI_output` (PPUCTRL bit
7). /NMI is pulled low exactly when **both are 1**. Source:
[NMI, Operation](https://www.nesdev.org/wiki/NMI#Operation).

1. At scanline 241, dot 1: `vblank_flag = 1`.
2. At scanline 261, dot 1: `vblank_flag = 0`.
3. Reading `$2002` returns the old flag in bit 7 and then clears it.
4. Writing `$2000` sets `NMI_output` from bit 7.

Consequences:

- **Enabling NMI while the flag is already set** (0 to 1 in PPUCTRL bit 7)
  creates a falling edge and triggers an NMI right away (after the *next*
  instruction, per `ppu_vbl_nmi` test 4-11 "Immediate occurrence should be
  after NEXT instruction"). Writing `$80` when already enabled does nothing;
  toggling off and on again triggers again. Source:
  [PPU registers, Vblank NMI](https://www.nesdev.org/wiki/PPU_registers#Vblank_NMI)
  and ppu_vbl_nmi readme 04-nmi_control.
- **Race at the exact set time.** Reading `$2002` one PPU clock *before* the
  flag would be set returns 0 and the flag is then never set that frame, and
  no NMI occurs. Reading on the same dot or one dot later returns 1 and clears
  it, but still no NMI. Two or more dots away behaves normally. Source:
  [PPU frame timing, VBL Flag Timing](https://www.nesdev.org/wiki/PPU_frame_timing#VBL_Flag_Timing).
  Test table (`06-suppression`, one PPU clock later per row): rows 00-03
  `- N`, row 04 `- -`, rows 05-06 `V -`, rows 07+ `V N` (flag-read, NMI).
- The flag clears 6820 PPU clocks (exactly 20 lines) after it was set, at the
  start of the pre-render line. Test `03-vbl_clear_time`.
- Waiting for vblank by spinning on `$2002` can miss a frame because of that
  race; NMI is the reliable method. Source: [NMI, Race condition](https://www.nesdev.org/wiki/NMI#Race_condition).
- `02-vbl_set_time` reads `$2002` twice, one PPU clock later each row. Its
  readme lists rows 00-03 as `- V` (first read sees clear, second sees set),
  row 04 as `- -` (setting is suppressed), and rows 05-08 as `V -`. The readme
  notes that after some resets row 03 shows `- -` instead: the CPU/PPU clock
  alignment at power-up varies. Source: ppu_vbl_nmi readme, 02-vbl_set_time.

The expected results of the NMI-timing tests (05, 07, 08) are in
`ppu-nmi-timing.md`.

Emulation hint: model the NMI line as `vblank_flag && NMI_output`, detect falling
edges, and let the CPU poll at the point described in `cpu-6502.md`
section 5. Source: [CPU interrupts](https://www.nesdev.org/wiki/CPU_interrupts).

## 5. Sprites and OAM

OAM is 256 bytes: 64 sprites x 4 bytes. Source: [PPU OAM](https://www.nesdev.org/wiki/PPU_OAM).

| Byte | Meaning |
|---|---|
| 0 | Y of the top edge, **minus 1** (the sprite is drawn starting at scanline `Y+1`); Y >= `$EF` hides it |
| 1 | Tile index. 8x16 mode: bit 0 picks the pattern table, bits 7-1 the tile pair (`tile & $FE`, bottom half is the next tile) |
| 2 | Attributes: bits 1-0 palette (4-7 of sprite palettes), bit 5 priority (1 = behind background), bit 6 flip horizontal, bit 7 flip vertical. Bits 2-4 read back 0 |
| 3 | X of the left edge |

- In 8x16 mode, vertical flip flips each tile *and* swaps their order.
- A sprite cannot appear on scanline 0 and can only hang off the right/bottom
  edge, never the left/top. Source: [PPU OAM, Byte 0-3](https://www.nesdev.org/wiki/PPU_OAM#OAM_(Sprite)_Data).
- Lower OAM index = higher priority among sprites. Sprite vs background:
  background pixel 0 shows the sprite; sprite pixel 0 shows the background;
  both opaque: the sprite's priority bit decides. The winning sprite is chosen
  first, then compared with the background. So a low-index sprite marked
  "behind background" beats a higher-index sprite that is marked "in front",
  and the background then appears in front of that second sprite (the
  "sprite priority quirk").
  Source: [PPU rendering, Priority multiplexer decision table](https://www.nesdev.org/wiki/PPU_rendering#Drawing_overview),
  [PPU sprite priority](https://www.nesdev.org/wiki/PPU_sprite_priority).

### Sprite evaluation (dots 65-256, for the next scanline)

1. Dots 1-64: secondary OAM (8 sprites x 4 bytes) is filled with `$FF`.
2. From `n = 0`, read sprite n's Y; if in range of the next line, copy its
   4 bytes into the next free slot. Move to `n + 1`. Continue until 8 sprites
   are found.
3. After 8 sprites, **overflow search** begins (the buggy part, section below).
4. Fetched sprite data (dots 257-320): empty slots fetch tile `$FF` and are made
   transparent. Sprite 0 hit needs sprite 0 to be in slot 0.

Source: [PPU sprite evaluation, Details](https://www.nesdev.org/wiki/PPU_sprite_evaluation#Details).
Evaluation runs if **either** BG or sprites are enabled; it does not run on the
pre-render line (hence the 1-scanline Y offset). Evaluation itself does not
cause sprite 0 hit.

### The sprite overflow bug

The flag is meant to mean "more than 8 sprites on this line". After finding 8
in-range sprites, the PPU keeps scanning for a 9th. The first check reads
sprite n's Y correctly. After that the address logic bug increments **both**
n (sprite) and m (byte offset) when a sprite is *not* in range, so it walks
diagonally through OAM: sprite 9's Y, sprite 10's *tile*, sprite 11's
*attribute*, sprite 12's *X*, sprite 13's Y again (m wraps), and so on, treating
those bytes as Y coordinates. Result: false positives and false negatives.
When a byte happens to be "in range", the flag sets and the PPU reads that
sprite's next 3 bytes (advancing n when m passes 3). Source:
[PPU sprite evaluation, Sprite overflow bug](https://www.nesdev.org/wiki/PPU_sprite_evaluation#Sprite_overflow_bug).

The `sprite_overflow_tests` ROMs check the details, e.g. "second byte of sprite
#10 is treated as its Y", "should be set when sprite Y coordinates are 239",
"not set when Y is 240 or 255", "set even if sprites are under the left clip",
"cleared at end of vblank even when rendering is off", and timing within a
CPU clock or two. Source: sprite_overflow_tests readme.

For a first implementation the simple approach is: run the real evaluation
algorithm (including the diagonal bug) once per scanline and set the flag at
the dot where it finds a hit. That is more exact than counting sprites.

### Sprite 0 hit

Flag (`$2002` bit 6) sets when an **opaque** sprite-0 pixel overlaps an
**opaque** background pixel. Opaque means pattern bits are non-zero, regardless
of palette colour and priority. It does **not** happen:

- when background or sprite rendering is off;
- at x = 0-7 if the left-column clip is on for either (PPUMASK bit 1 or 2 = 0);
- at x = 255;
- on any pixel where either is transparent;
- after the first hit in the frame (flag cleared at pre-render dot 1);
- (no special bottom-of-screen rule exists in hardware.) The result seen in
  test `07.screen_bottom` falls out of two other facts: a sprite is drawn
  starting on scanline `OAM Y + 1`, and scanline 240 is never rendered. The
  readme's coordinates are OAM Y values: OAM Y = 238 draws on scanline 239 and
  can hit ("Can hit when Y < 239"); OAM Y >= 239 would start on scanline 240 or
  later, so it always misses. Do not code a "no hit on scanline 239" rule.

Sources: [PPU OAM, Sprite 0 hits](https://www.nesdev.org/wiki/PPU_OAM#Sprite_0_hits),
[PPU registers, Sprite 0 hit flag](https://www.nesdev.org/wiki/PPU_registers#Sprite_0_hit_flag),
sprite_hit_tests_2005.10.05 readme (tests 01-11).

## 6. Rendering pixels

Per pixel, the PPU:

1. Takes a background pixel: two bits from the pattern shifters (selected by
   fine `x`) plus two palette bits from the attribute latches.
2. Takes the highest-priority non-transparent sprite pixel.
3. Chooses between them with the multiplexer above, then looks up the 5-bit
   index `S AA PP` (`S` = sprite or background palette set, `AA` palette, `PP`
   pixel) in palette RAM.
4. Left 8 pixels: masked by PPUMASK bits 1 (background) and 2 (sprites).

Source: [PPU rendering, Drawing overview](https://www.nesdev.org/wiki/PPU_rendering#Drawing_overview),
[PPU palettes, Palette RAM](https://www.nesdev.org/wiki/PPU_palettes#Palette_RAM).

When rendering is disabled the PPU shows the backdrop colour (`$3F00`) - except
if `v` points into palette RAM, then it shows that colour ("backdrop override").
Source: [PPU rendering, Rendering disabled](https://www.nesdev.org/wiki/PPU_rendering#Rendering_disabled).

## 7. OAM DMA

See `memory-map.md` section 4. Summary: write page to `$4014`, 513-514 CPU
cycles, 256 bytes copied to OAM starting at OAMADDR.

## 8. Palette RAM, mirroring and colour

Palette RAM is 32 bytes at PPU `$3F00-$3F1F`, mirrored through `$3F20-$3FFF`.
Source: [PPU palettes, Palette RAM](https://www.nesdev.org/wiki/PPU_palettes#Palette_RAM).

```
$3F00        universal background (backdrop) colour
$3F01-$3F03  background palette 0 colours 1-3
$3F04        (unused as a colour; shares storage with $3F14)
$3F05-$3F07  background palette 1
$3F08        shares storage with $3F18
$3F09-$3F0B  background palette 2
$3F0C        shares storage with $3F1C
$3F0D-$3F0F  background palette 3
$3F10        = mirror of $3F00     $3F14 = $3F04   $3F18 = $3F08   $3F1C = $3F0C
$3F11-$3F13, $3F15-$3F17, $3F19-$3F1B, $3F1D-$3F1F   sprite palettes 0-3 colours 1-3
```

- Entry 0 of every palette is transparent, and the sprite palettes' entry 0 are
  **the same storage** as the background palettes' entry 0. So `$3F10`,
  `$3F14`, `$3F18`, `$3F1C` alias `$3F00`, `$3F04`, `$3F08`, `$3F0C`. Writing
  one changes the other. Source: PPU palettes, "Palette RAM" paragraph.
- Colour values are 6 bits (64 colours); bits 7-6 are not stored. In greyscale
  mode the colour is ANDed with `$30` when read/drawn, but the stored data is
  not changed. Source: [PPU registers, Color control](https://www.nesdev.org/wiki/PPU_registers#Color_control).
- Colour = hue (low 4 bits) + value/brightness (bits 5-4). The 2C02 RGB table
  is on [PPU palettes](https://www.nesdev.org/wiki/PPU_palettes#2C02). The
  wiki does not define a single "correct" RGB; pick a common palette (the
  project should store one in `src/nes/ppu/`).
- Emphasis bits (PPUMASK 7-5) darken the other two channels.

## 9. NTSC numbers to put in `REGIONS.ntsc`

| Field | Value | Source |
|---|---|---|
| dots per scanline | 341 | [PPU rendering](https://www.nesdev.org/wiki/PPU_rendering#Line-by-line_timing) |
| scanlines per frame | 262 | same |
| visible lines | 240 | same |
| vblank start line (flag set at dot 1) | 241 | [NMI](https://www.nesdev.org/wiki/NMI#Operation) |
| pre-render line | 261 | same |
| odd-frame skipped dot | (339, 261) -> (0, 0) | [PPU frame timing](https://www.nesdev.org/wiki/PPU_frame_timing#Even/Odd_Frames) |
| dots per CPU cycle | 3 | [Cycle reference chart](https://www.nesdev.org/wiki/Cycle_reference_chart) |
| frame rate | 60.0988 Hz | same |

## 10. Test ROM map

| ROM | What it tests | Where covered |
|---|---|---|
| `ppu_vbl_nmi` 01-10 | vblank set/clear time, NMI control and timing, suppression, even/odd | sections 3-4 |
| `sprite_hit_tests_2005.10.05` 01-11 | basics, alignment, flip, left clip, right edge, bottom, 8x16, timing | section 5 |
| `sprite_overflow_tests` 1-5 | flag basics, details, timing, obscure diagonal bug, emulator tricks | section 5 |
