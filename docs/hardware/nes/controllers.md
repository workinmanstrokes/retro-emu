# The standard controller

The NES joypad is the simplest part of the machine: eight buttons, a shift
register, and two CPU addresses. The CPU first tells the pad to "take a
snapshot" of the buttons, then reads the snapshot back one button at a time.

Sources: [Standard controller](https://www.nesdev.org/wiki/Standard_controller),
[Controller reading](https://www.nesdev.org/wiki/Controller_reading).

## 1. The protocol

```
CPU writes 1 to $4016      (strobe high: the pad keeps copying live button states
                            into its shift register, reads return button A)
CPU writes 0 to $4016      (strobe low: the copy stops; snapshot is frozen)
CPU reads $4016  x8        bit 0 of each read = A, B, Select, Start, Up, Down, Left, Right
CPU reads $4016  again     bit 0 = 1 forever (official pads shift in 1s after 8 reads)
```

- Controller 1 is read at `$4016`, controller 2 at `$4017` (reads). Both are
  snapshotted by one write to `$4016`.
- Only **bit 0** of the write matters to a standard pad; it is the "strobe"
  (the 4021 shift register's parallel/serial control). Bits 1-2 of the written
  value are latched for expansion devices and can be ignored. Source:
  [Controller reading, $4016 Write](https://www.nesdev.org/wiki/Controller_reading#$4016_Write).
- Button order in the 8-bit report (first read to last): **A, B, Select, Start,
  Up, Down, Left, Right**. A pressed button reads as **1** in bit 0. Source:
  [Standard controller, Report](https://www.nesdev.org/wiki/Standard_controller#Report).
- While the strobe is high, every read returns the live state of button A (the
  shift register keeps reloading). A "1 then 0" write sequence is therefore
  required to get a stable snapshot. Source:
  [Standard controller, Input ($4016 write)](https://www.nesdev.org/wiki/Standard_controller#Input_($4016_write)).
- After 8 reads, official controllers return 1 (the shift register fills with
  1s). Third-party pads may return 0. Same page, "Output".
- A controller that is not plugged in reads 0. Same page.

### What the other seven bits of a read contain

A read of `$4016/$4017` drives only bits 4-0 (bit 0 = the pad). The upper
three bits are **open bus**: they repeat the high byte of the address, `$40`,
so a normal read returns `$40` (button up) or `$41` (button down). Games such
as Paperboy and the Mindscape titles (Mad Max, Dirty Harry, Captain Planet) check
for exactly `$41`. Emulate by returning `(0x40 | bit)` for the standard pad.
Source: [Standard controller, Output](https://www.nesdev.org/wiki/Standard_controller#Output_($4016/$4017_read)),
[Open bus behavior, CPU open bus](https://www.nesdev.org/wiki/Open_bus_behavior#CPU_open_bus).

Famicom extras (optional; not needed for NES ROMs): bit 1 is the expansion
port pad, bit 2 of `$4016` the player-2 microphone, and the hard-wired pad II
has no Select/Start. Source: Standard controller, "Famicom".

## 2. A small emulator model

```
state:  strobe (bool), shift[2] (byte), buttons[2] (byte; bit0=A ... bit7=Right)

write $4016 (value):
    newStrobe = value & 1
    if newStrobe or strobe:                       (high now, or just falling: take the snapshot)
        shift[0] = buttons[0]; shift[1] = buttons[1]
    strobe = newStrobe                            (once low, the snapshot stays frozen)

read $4016 / $4017 (port p):
    if strobe: bit = buttons[p] & 1                          (always A)
    else:      bit = shift[p] & 1;  shift[p] = (shift[p] >> 1) | 0x80    (shift in 1s)
    return 0x40 | bit
```

This is the model implied by the 4021 behaviour on the Standard controller
page (unpressed buttons latch as 1 in the chip, the NES inverts the signal, and
a ground on the serial input shifts in 0s, which become 1s after inversion).
The "shift in 0x80" detail is how we encode "reads past eight return 1".

## 3. DPCM conflict (optional)

On NTSC consoles, a DMC DMA fetch that coincides with a controller read adds an
extra clock pulse, so the shift register drops a bit; games see a spurious
Right press and protect themselves by reading the pad until two reads match.
This is rarely emulated; the first emulator version can skip it. Source:
[Controller reading, DPCM conflict](https://www.nesdev.org/wiki/Controller_reading#DPCM_conflict)
and [DMA, Register conflicts](https://www.nesdev.org/wiki/DMA#Register_conflicts).

## 4. Mapping touch controls (project note)

On the phone the on-screen pad just sets bits in `buttons[0]`. Remember to
clear all bits when the page is hidden so that a button is never "stuck" when
the game resumes. (Design suggestion for the shell; no wiki source.)
