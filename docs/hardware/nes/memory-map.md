# Memory maps, mirrors and DMA

The NES has two separate address spaces: the CPU's and the PPU's. Neither chip
can see the other's memory directly. This note maps both, explains mirroring
(the same byte appearing at several addresses), what happens when you read
an address nothing answers, and how DMA steals CPU time.

## 1. CPU address space (16-bit, `$0000-$FFFF`)

| Range | Size | What is there |
|---|---|---|
| `$0000-$07FF` | 2 KB | Internal RAM |
| `$0800-$1FFF` | | Mirrors of `$0000-$07FF` (3 copies) |
| `$2000-$2007` | 8 B | PPU registers |
| `$2008-$3FFF` | | Mirrors of `$2000-$2007`, repeating every 8 bytes |
| `$4000-$4017` | 24 B | APU and I/O registers (includes OAM DMA at `$4014`, controllers `$4016/7`) |
| `$4018-$401F` | 8 B | Normally-disabled APU/test functions (`CPU Test Mode`); treat as unmapped |
| `$4020-$FFFF` | | Cartridge: usually `$6000-$7FFF` work/save RAM, `$8000-$FFFF` PRG-ROM and mapper registers |

Source: [CPU memory map](https://www.nesdev.org/wiki/CPU_memory_map).

Details that matter:

- Mirroring happens because address lines are ignored. RAM: use
  `addr & 0x07FF`. PPU registers: use `0x2000 | (addr & 7)`. Source:
  [Mirroring, Memory Mirroring](https://www.nesdev.org/wiki/Mirroring#Memory_Mirroring).
- Page zero (`$0000-$00FF`) is cheap to access and the stack is page one
  (`$0100-$01FF`). `$0200-$02FF` is conventionally the sprite buffer that is
  copied to the PPU by OAM DMA. Source: CPU memory map, bullet list.
- Interrupt vectors are fixed at the top of cartridge space and come from the
  cartridge: `$FFFA/B` NMI, `$FFFC/D` reset, `$FFFE/F` IRQ and BRK. Mappers
  must keep those bytes visible in every bank configuration the game can be in
  at that moment. Source: CPU memory map, "interrupt vectors" bullet.
- The cartridge can watch every CPU read and write, even outside its own
  range, except reads of `$4015` (internal to the CPU). Source: same page.
- DPCM sample data lives in `$C000-$FFFF`, and the sample address wraps from
  `$FFFF` to `$8000`. Source: CPU memory map, DPCM bullet.

### Where each register range is documented

| Range | Note |
|---|---|
| `$2000-$2007`, `$4014` | `ppu.md` |
| `$4000-$4013`, `$4015`, `$4017` | `apu.md` |
| `$4016`, `$4017` (reads) | `controllers.md` |
| `$6000-$FFFF` writes | `cartridges-mappers.md` |

(`$4017` is two things at once: **writes** go to the APU frame counter,
**reads** return controller 2. Same address, different direction.)

## 2. Open bus

If no device answers a read, the value you get is "open bus": the last value
that was on the data bus. In practice, the byte most recently fetched.
Useful cases (all from
[Open bus behavior, CPU open bus](https://www.nesdev.org/wiki/Open_bus_behavior#CPU_open_bus)):

- Absolute reads leave the **high byte of the operand** as the last bus value.
  Indexed and indirect reads use the high byte of the *base* address (index not
  yet applied).
- Controller ports `$4016/$4017` drive only bits 4-0; bits 7-5 keep the
  previous bus value, typically `010` from the `$40` high byte, so a read with
  no buttons pressed is `$40` and with the A button pressed `$41`. Some games
  depend on that exact value. Source:
  [Standard controller, Output](https://www.nesdev.org/wiki/Standard_controller#Output_($4016/$4017_read)).
- Reading `$4015` does **not** update the bus (the external bus is
  disconnected), and its bit 5 is open bus. Source:
  [APU, Status](https://www.nesdev.org/wiki/APU#Status_($4015)).
- Reading `$6000-$7FFF` on a cartridge with no RAM there also returns open
  bus; the NES 2.0 header can say "no PRG-RAM" (see `cartridges-mappers.md`).
- A DMC DMA can change the "last value read" if it lands mid-instruction.

An emulator needs a single `lastBusValue` byte updated on every CPU read/write.
This is only required by a few tests and games, so keep the hook but do not
over-engineer it.

## 3. PPU address space (14-bit, `$0000-$3FFF`)

| Range | What is there | Who provides it |
|---|---|---|
| `$0000-$0FFF` | Pattern table 0 (tile graphics) | Cartridge (CHR-ROM or CHR-RAM) |
| `$1000-$1FFF` | Pattern table 1 | Cartridge |
| `$2000-$23BF` | Nametable 0 (30 rows x 32 tiles = 960 bytes) | Console VRAM (via cartridge wiring) |
| `$23C0-$23FF` | Attribute table 0 (64 bytes) | |
| `$2400-$27FF` | Nametable 1 + attributes | |
| `$2800-$2BFF` | Nametable 2 + attributes | |
| `$2C00-$2FFF` | Nametable 3 + attributes | |
| `$3000-$3EFF` | Usually a mirror of `$2000-$2EFF` | |
| `$3F00-$3F1F` | Palette RAM (32 bytes) | Inside the PPU |
| `$3F20-$3FFF` | Mirrors of `$3F00-$3F1F` | |

Source: [PPU memory map](https://www.nesdev.org/wiki/PPU_memory_map).

Also inside the PPU but *not* in this address space: **OAM**, 256 bytes holding
64 sprites x 4 bytes (reached through `$2003/$2004/$4014`). See `ppu.md`.

The console has only **2 KB of VRAM** for nametables, enough for two of the
four logical screens. How the four logical nametables map onto those 2 KB is
decided by the cartridge ("nametable mirroring"):

```
                 Vertical mirroring        Horizontal mirroring
                 (side-by-side layout)     (stacked layout)
                 $2000 $2400               $2000 $2400
                 +---+ +---+               +---+ +---+
                 | A | | B |               | A | | A |
                 +---+ +---+               +---+ +---+
                 $2800 $2C00               $2800 $2C00
                 +---+ +---+               +---+ +---+
                 | A | | B |               | B | | B |
                 +---+ +---+               +---+ +---+
   wiring        PPU A10 -> VRAM A10       PPU A11 -> VRAM A10
   used for      horizontal scrolling      vertical scrolling
```

- **Single-screen** (one-screen A or B): all four nametables are the same 1 KB.
  Needs a mapper (MMC1, AxROM, ...).
- **Four-screen**: the cartridge supplies 2 KB extra VRAM so all four are
  distinct (a few boards; iNES header bit 3, see `cartridges-mappers.md`).
- Naming trap: the wiki calls the left diagram a "horizontal arrangement" that
  yields "vertical mirroring", and iNES flag bit 0 = 1 means this vertical
  mirroring. In code, store the mapping as four indexes into 2 KB, e.g.
  vertical = `[0,1,0,1]`, horizontal = `[0,0,1,1]`, one-screen A = `[0,0,0,0]`,
  one-screen B = `[1,1,1,1]`.

Source: [Mirroring, Nametable Mirroring](https://www.nesdev.org/wiki/Mirroring#Nametable_Mirroring)
(the diagrams there), [INES, Flags 6](https://www.nesdev.org/wiki/INES#Flags_6).

Palette mirroring is described in `ppu.md` section 8.

## 4. OAM DMA (`$4014`)

Writing a page number `N` to `$4014` copies the 256 bytes `$NN00-$NNFF` into
PPU OAM by performing 256 writes to `$2004`. The CPU is frozen while this
runs. Source: [PPU OAM, DMA](https://www.nesdev.org/wiki/PPU_OAM#DMA) and
[DMA, OAM DMA](https://www.nesdev.org/wiki/DMA#OAM_DMA).

Cycle cost:

```
write to $4014 (normal write cycle, counted in the STA itself)
  halt cycle (the CPU is stopped on the next cycle)
  [alignment cycle]  only if needed so the copy starts on a "get" cycle
  256 x ( read cycle from source + write cycle to $2004 )   = 512 cycles
```

- Total stall: **513 cycles**, or **514** when an alignment cycle is needed.
  The older rule of thumb: 513, plus 1 if the write happened on an odd CPU
  cycle. Sources: [PPU OAM, DMA](https://www.nesdev.org/wiki/PPU_OAM#DMA),
  [Cycle reference chart](https://www.nesdev.org/wiki/Cycle_reference_chart#CPU_cycle_counts).
- Source disagreement to resolve in code: the Cycle reference chart says "+1 if
  starting on CPU get cycles", while the DMA page's examples and PPU OAM say
  +1 on an odd cycle / when the write lands on a "put" cycle. The DMA page
  explains that "get" and "put" are the two halves of an APU cycle and that
  which CPU parity is which is random at power-on. For an emulator with a
  single CPU cycle counter, use: `513 + (cpuCycle & 1)` where `cpuCycle` is the
  cycle number of the `$4014` write. This is the "odd cycle" convention stated
  in [PPU OAM](https://www.nesdev.org/wiki/PPU_OAM#DMA). Which parity is
  really "put" depends on the power-up alignment, so treat the choice as
  an emulator convention and keep it in one place (flagged as uncertain in
  the task report).
- The page copied is the *last* value written, so `INC $4014` (which writes
  twice) copies the second page. Source: DMA, OAM DMA.
- Because OAM is written through `$2004`, the write goes to the current OAM
  address (`$2003`) and wraps after 256 bytes. Programs write `$00` to `$2003`
  first. Source: [PPU registers, OAMADDR](https://www.nesdev.org/wiki/PPU_registers#OAMADDR_-_Sprite_RAM_address_($2003_write)).
- During rendering OAM writes are glitchy, so only use it in vblank.

## 5. DMC DMA

The DMC channel fetches sample bytes by stealing cycles: it halts the CPU for
**3 or 4 cycles** per byte (sometimes more when delayed by consecutive CPU
writes or other bugs). Source: [DMA, DMC DMA](https://www.nesdev.org/wiki/DMA#DMC_DMA).

- The DMA can only halt the CPU on a *read* cycle; if the CPU is mid-write it
  waits (up to 2 cycles for a read-modify-write, up to 3 for an interrupt
  sequence).
- While halted, the NTSC 2A03 repeats the interrupted read each idle cycle.
  If that read has a side effect (`$2002`, `$2007`, `$4015`, `$4016/7`) the
  extra reads corrupt data. This is why games read controllers twice until two
  reads agree. Source: [DMA, Register conflicts](https://www.nesdev.org/wiki/DMA#Register_conflicts).
- When a DMC DMA overlaps an OAM DMA it normally costs 2 extra cycles in total.
  Source: [DMA, DMC DMA during OAM DMA](https://www.nesdev.org/wiki/DMA#DMC_DMA_during_OAM_DMA).
- Editor's recommendation (not a wiki statement): a first version may use a
  fixed 4-cycle stall per DMC byte and mark it in the code; the exact
  3/4-cycle behaviour above matters only for cycle-exact tests.

## 6. Cartridge bus conflicts

Simple discrete-logic mappers (UxROM, CNROM, NROM-like boards) let the ROM
chip keep driving the data bus while the CPU writes a bank number. The value
the mapper sees is then the CPU's value ANDed with the ROM byte at that
address ("AND-type bus conflict"). Games work around it by writing a value to
an address whose ROM byte equals that value. Source:
[CNROM, Bank Select](https://www.nesdev.org/wiki/CNROM#Bank_Select:_responds_to_writes_to_CPU_$8000-$FFFF)
and [UxROM, Bank select](https://www.nesdev.org/wiki/UxROM#Bank_select_($8000-$FFFF)).
The details per mapper are in `cartridges-mappers.md`.

## 7. Clock ratios in one place

| Thing | NTSC value | Source |
|---|---|---|
| CPU cycle | 1 per 12 master clocks, 1.789773 MHz | [CPU](https://www.nesdev.org/wiki/CPU) |
| PPU dot | 1 per 4 master clocks; **3 dots per CPU cycle** | [Cycle reference chart](https://www.nesdev.org/wiki/Cycle_reference_chart) |
| Scanline | 341 dots = 113 2/3 CPU cycles | same |
| Frame | 29780.5 CPU cycles (rendering on; 29780 2/3 if off) | same |
| Frame rate | 60.0988 Hz | same |
| APU cycle | 2 CPU cycles | [APU Frame Counter](https://www.nesdev.org/wiki/APU_Frame_Counter) |

(Emulating the CPU at 21441960 Hz, i.e. `(341*262 - 0.5)*4*60`, gives a
steady 60.00 fps; see [CPU, Notes](https://www.nesdev.org/wiki/CPU#Notes).)
