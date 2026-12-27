# The APU: five sound channels

The audio processing unit lives inside the same chip as the CPU. It has five
channels (two pulse, one triangle, one noise, one DMC sample player), a
"frame counter" that slowly ticks the channels' envelopes and length timers,
and a mixer that squashes everything into one number. Source overview:
[APU](https://www.nesdev.org/wiki/APU).

Clock facts used throughout (NTSC): the **CPU** clock is 1.789773 MHz. The **APU
cycle** is two CPU cycles. Pulse, noise and DMC timers are described in CPU
cycles below; check each section for which clock it uses. Source:
[APU Frame Counter](https://www.nesdev.org/wiki/APU_Frame_Counter),
[APU Pulse](https://www.nesdev.org/wiki/APU_Pulse),
[APU Triangle](https://www.nesdev.org/wiki/APU_Triangle).

## 1. Register map

| Address | Channel | Fields |
|---|---|---|
| `$4000-$4003` | Pulse 1 | `DDLC VVVV`, sweep `EPPP NSSS`, timer low, `LLLL LTTT` |
| `$4004-$4007` | Pulse 2 | same layout |
| `$4008-$400B` | Triangle | `CRRR RRRR`, unused, timer low, `LLLL LTTT` |
| `$400C-$400F` | Noise | `--LC VVVV`, unused, `M--- PPPP`, `LLLL L---` |
| `$4010-$4013` | DMC | `IL-- RRRR`, `-DDD DDDD`, address, length |
| `$4015` | Status | write `---D NT21` enables; read `IF-D NT21` |
| `$4017` | Frame counter | write `MI-- ----` (reads are controller 2) |

Source: [APU, Registers](https://www.nesdev.org/wiki/APU#Registers).

### `$4015` status

- **Write** `---D NT21`: a 0 bit forces that channel's length counter to 0 (and
  it cannot be reloaded while disabled). For the DMC, 0 clears the bytes
  remaining; 1 restarts the sample only if the bytes remaining is 0. Any write
  clears the DMC interrupt flag. Reset behaves like writing `$00`.
- **Read** `IF-D NT21`: `I` DMC IRQ flag, `F` frame IRQ flag, `D` DMC has
  bytes remaining, `N/T/2/1` that channel's length counter is non-zero (the
  triangle's linear counter is irrelevant here). Reading **clears the frame
  IRQ flag** but not the DMC one. If the frame flag is being set on the same
  cycle, it reads 1 and is **not** cleared. Bit 5 is open bus; the read does
  not disturb the CPU data bus.
- Source: [APU, Status ($4015)](https://www.nesdev.org/wiki/APU#Status_($4015)).

## 2. The frame counter (`$4017` write)

It produces two kinds of ticks: **quarter-frame** ticks (clock envelopes and
the triangle's linear counter, roughly 240 Hz) and **half-frame** ticks (clock
length counters and sweeps, roughly 120 Hz), plus an optional IRQ. Source:
[APU Frame Counter](https://www.nesdev.org/wiki/APU_Frame_Counter).

Mode bit M (bit 7) and inhibit I (bit 6):

```
 4-step mode (M = 0)                       5-step mode (M = 1)
 step  APU cycle   quarter half IRQ        step  APU cycle   quarter half
  1     3728.5      yes     -    -          1     3728.5      yes     -
  2     7456.5      yes    yes   -          2     7456.5      yes    yes
  3    11185.5      yes     -    -          3    11185.5      yes     -
  4    14914   (IRQ flag set, if I = 0)     4    14914.5       -      -
       14914.5     yes    yes  set          5    18640.5      yes    yes
       14915 (=0)  -       -   set               18641 (=0, wraps)
```

(The wiki lists the "PUT" cycle for the clocks, i.e. the step lands half an APU
cycle later than the integer shown; the table above adds the .5.) The two
modes repeat; in CPU cycles after the write take roughly step x2: 7457,
14913, 22371, 29829 for the 4-step mode, and 37281 for the extra 5-step
event. These CPU-cycle numbers are our conversion of the wiki's APU-cycle
table (x 2 + 1); the wiki warns that the write itself takes effect with a
delay (below).

- **4-step mode** sets the IRQ flag at the end of the sequence (three
  consecutive CPU cycles around APU cycle 14914 and 14915) if the inhibit bit
  is clear: every 29830 CPU cycles.
- **5-step mode never sets the IRQ flag**. Both a quarter and a half tick occur
  at the 5th step; there is no tick at step 4.
- The IRQ flag is level-driven into the CPU's IRQ line. Clear it by reading
  `$4015` or writing `$4017` with I = 1. Writing I = 1 also prevents setting.
- **Write side effects**: writing `$4017` resets the sequencer. The reset takes
  effect 3 CPU cycles after the write (4 if the write lands between APU
  cycles). If M = 1 the write immediately generates both a quarter and a half
  tick. Writing `$00` or `$80` does not clear the IRQ flag; `$40`/`$C0` do.
- Power-up: `$4017` acts as `$00` (IRQ enabled); the frame counter runs from
  power-on.
- Source for these bullets: [APU Frame Counter](https://www.nesdev.org/wiki/APU_Frame_Counter)
  and [CPU power up state](https://www.nesdev.org/wiki/CPU_power_up_state#APU);
  tests in `apu_test` (`1-len_ctr`: "writing $80 to $4017 should clock length
  immediately, writing 0 shouldn't"; `3-irq_flag`; `6-irq_flag_timing`: flag
  set three times in a row, 29831 clocks after writing `$00`).

## 3. Shared building blocks

### Length counter

- Loaded from the 5-bit index in the channel's last register using this table
  (only if the channel is enabled in `$4015`):

```
      0   1   2   3   4   5   6   7    8   9   A   B   C   D   E   F
00-0F 10 254  20   2  40   4  80   6  160   8  60  10  14  12  26  14
10-1F 12  16  24  18  48  20  96  22  192  24  72  26  16  28  32  30
```

- Clocked by half-frame ticks. It counts down unless it is 0 or the **halt**
  flag is set. A channel whose length counter is 0 outputs silence.
- Halt flag: pulse/noise bit 5 of `$4000/$4004/$400C`; triangle bit 7 of
  `$4008` (also that channel's linear-counter "control" flag).
- Source: [APU Length Counter](https://www.nesdev.org/wiki/APU_Length_Counter).

### Envelope (pulse 1/2 and noise)

Registers `$4000/$4004/$400C`: bit 5 loop (= length halt), bit 4 constant
volume, bits 3-0 volume V (and divider period V+1 quarter ticks). Writing
`$4003/$4007/$400F` sets the envelope **start flag**. On each quarter tick:

- if the start flag is set: clear it, set decay level to 15, reload divider;
- else clock the divider; when it reaches 0 reload it from V and clock the
  decay: if decay > 0 decrement it, else if loop is set set it back to 15.

Output volume = V if constant-volume is set, otherwise the decay level. The
envelope keeps running even in constant-volume mode. Source:
[APU Envelope](https://www.nesdev.org/wiki/APU_Envelope).

## 4. Pulse channels (`$4000-$4007`)

Source: [APU Pulse](https://www.nesdev.org/wiki/APU_Pulse).

- 11-bit timer period `t`. Timer is clocked every **APU cycle** (every 2 CPU
  cycles) and advances an 8-step duty sequencer each time it wraps, so the
  frequency is `f = fCPU / (16 * (t + 1))`.
- Duty waveforms (index `DD` of `$4000`), as the wiki lists them for stepping
  0 to 7: 0: `01000000` (12.5 %), 1: `01100000` (25 %), 2: `01111000`
  (50 %), 3: `10011111` (25 % negated). Real hardware stores the reversed
  patterns and counts the step down, which gives these waveforms (see the
  "Implementation details" table on the same page).
- Writing `$4003/$4007` loads the length counter, restarts the envelope and
  **resets the sequencer phase** (not the timer).
- The channel outputs 0 if the sequencer output is 0, or the length counter is 0,
  or the timer period `t < 8`, or the sweep unit mutes it.

### Sweep unit (`$4001/$4005`: `EPPP NSSS`)

- Target period = `t + change`, where `change = t >> S`, negated if N is set;
  clamped at 0. Pulse 1 negates by **one's complement** (`-change - 1`), pulse
  2 by two's complement (`-change`). The only difference between the two pulse
  channels.
- If the target period exceeds `$7FF` the channel is **muted**, even if the
  sweep is disabled (so setting N prevents muting when disabled).
- On each half-frame tick: if the sweep divider is 0 and enabled and S != 0
  and the channel is not muted, set `t = target`. Then if the divider is 0 or
  the reload flag is set, reload the divider with P and clear the flag;
  otherwise decrement it. A write to `$4001/$4005` sets the reload flag.
- Source: [APU Pulse, Sweep unit operation](https://www.nesdev.org/wiki/APU_Pulse#Sweep_unit_operation)
  (the shortcut page [APU Sweep](https://www.nesdev.org/wiki/APU_Sweep) redirects there).

## 5. Triangle (`$4008-$400B`)

Source: [APU Triangle](https://www.nesdev.org/wiki/APU_Triangle).

- A 32-step sequence `15,14,...,0,0,1,...,15` (4-bit output). Its timer runs at
  the **CPU** clock (not halved): `f = fCPU / (32 * (t + 1))`, one octave lower
  than a pulse with the same `t`.
- The sequencer advances only while **both** the linear counter and the length
  counter are non-zero. When halted it keeps outputting its last value (no
  click to 0).
- **Linear counter** (7-bit reload value R in `$4008`, control flag C = bit 7):
  on each quarter tick, if the reload flag is set load R, otherwise if it is
  non-zero decrement; then if C is clear, clear the reload flag. Writing
  `$400B` sets the reload flag (and loads the length counter).
- There is no way to reset its phase. The fastest rates are ultrasonic (up to
  fCPU/32 = 55.9 kHz) and get averaged out by the console's filters; the wiki
  notes some games "silence" the channel by setting period 0, causing a pop.

## 6. Noise (`$400C-$400F`)

Source: [APU Noise](https://www.nesdev.org/wiki/APU_Noise).

- 15-bit shift register (LFSR). The wiki's power-up table lists it as
  `$0000` with the note "first clock shifts in a 1"
  ([CPU power up state](https://www.nesdev.org/wiki/CPU_power_up_state#APU)).
  The APU Noise page itself says "On power-up, the shift register is loaded
  with the value 1. Reset does not affect shift register"
  ([APU Noise, Operation](https://www.nesdev.org/wiki/APU_Noise#Operation)),
  and an all-zero register would stay zero with the feedback rule below. So
  seed it with **1** and leave it alone on reset; the power-up table's `$0000`
  footnote is a minor disagreement.
- On each timer clock: `feedback = bit0 XOR (mode ? bit6 : bit1)`; shift right
  by one; put the feedback in bit 14. Mode `M` is bit 7 of `$400E`.
- Output volume (envelope) is 0 when bit 0 of the shift register is 1 or the
  length counter is 0.
- Timer period in **CPU cycles** between shifts, by the 4-bit index P:

```
      0  1   2   3   4   5    6    7    8    9    A    B    C     D     E     F
NTSC  4  8  16  32  64  96  128  160  202  254  380  508  762  1016  2034  4068
```

  (PAL values differ: 4 8 14 30 60 88 118 148 188 236 354 472 708 944 1890
  3778. Early 2A03 chips had 2046 at index F; ignore.)

## 7. DMC, the sample channel (`$4010-$4013`)

Source: [APU DMC](https://www.nesdev.org/wiki/APU_DMC).

- `$4010`: bit 7 IRQ enable, bit 6 loop, bits 3-0 rate index. Output-unit period
  in **CPU cycles** per bit, NTSC:

```
rate  0   1   2   3   4   5   6   7   8   9   A   B   C  D  E  F
     428 380 340 320 286 254 226 214 190 160 142 128 106 84 72 54
```

- `$4011`: loads the 7-bit output level directly (even when playing).
- `$4012`: sample address = `$C000 + A * 64`.
- `$4013`: sample length = `L * 16 + 1` bytes.
- **Memory reader**: when the sample buffer is empty and bytes remain, DMC DMA
  fetches the next byte (halting the CPU, see `memory-map.md` section 5),
  increments the address (wrapping `$FFFF` to `$8000`), decrements the
  remaining count. When it reaches 0: if loop, restart the sample; else if the
  IRQ-enable bit is set, set the DMC IRQ flag. A looped sample never raises the
  IRQ.
- **Output unit**: every timer period, take bit 0 of the 8-bit shift register;
  if 1 and level < 126 add **2**; if 0 and level > 1 subtract **2**; shift
  right. After 8 bits, load a new byte from the buffer if it has one, otherwise
  go silent for the next 8 clocks (the level stays). Playback does not start
  instantly after enabling; it can take up to 8 timer clocks.
- The DMC IRQ flag is cleared by writing `$4015` or by clearing the enable bit
  in `$4010`. It drives the CPU IRQ line.
- Tests: `apu_test` 7-dmc_basics (e.g. "`$4013`=0 gives a 1-byte sample",
  "looped sample never sets the IRQ flag", "reading the flag does not clear
  it") and 8-dmc_rates.

## 8. Mixer

The channel outputs are not added linearly. Source:
[APU Mixer](https://www.nesdev.org/wiki/APU_Mixer).

```
output   = pulse_out + tnd_out
pulse_out = 95.88 / ( 8128 / (pulse1 + pulse2) + 100 )         (0 if both are 0)
tnd_out   = 159.79 / ( 1 / ( triangle/8227 + noise/12241 + dmc/22638 ) + 100 )   (0 if all 0)
```

Inputs: pulse1, pulse2, triangle, noise are 0-15; dmc is 0-127. Output is in
roughly 0.0-1.0. Faster approximations from the same page:

```
pulse_table[n] = 95.52 / (8128.0 / n + 100)          n = pulse1 + pulse2   (0..30)
tnd_table[n]   = 163.67 / (24329.0 / n + 100)        n = 3*triangle + 2*noise + dmc   (0..202)
linear:  0.00752*(p1+p2)  +  0.00851*tri + 0.00494*noise + 0.00335*dmc
```

(The table numerators 95.52 and 163.67 are slightly adjusted from the exact
formulas to keep the output range normalised.)

Hardware filters after the DACs (for realism, optional): a 90 Hz first-order
high-pass, a 14 kHz first-order low-pass, plus an unneeded higher-order low-pass.
Source: APU Mixer, intro. (The Famicom has a different, 37 Hz high-pass chain.)

## 9. Tests

| ROM (apu_test) | What it checks |
|---|---|
| 1-len_ctr | length counter load, `$4015`, halt, `$4017 = $80` clocking |
| 2-len_table | all 32 length table entries |
| 3-irq_flag | frame IRQ set/clear rules |
| 4-jitter | APU/CPU alignment jitter |
| 5-len_timing | exact length-clock times in both modes |
| 6-irq_flag_timing | flag set three times, 29831 clocks after `$4017 = $00` |
| 7-dmc_basics | DMC state machine and IRQ |
| 8-dmc_rates | the 16 DMC rates |

Source: apu_test readme (christopherpow/nes-test-roms at commit
95d8f621ae55cee0d09b91519a8989ae0e64753b).
