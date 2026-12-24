// Region timing. Chips take their timing from here and never hard-code it.

export interface RegionTiming {
  masterHz: number;
  cpuDivider: number;
  ppuDivider: number;
  scanlines: number;
  dotsPerLine: number;
  vblankLine: number;
  fps: number;
  /** With rendering on, every other frame drops the pre-render line's last dot (an NTSC 2C02 trait). */
  oddFrameSkip: boolean;
  /** CPU clock in Hz (master / cpuDivider); the audio resampler's input rate. */
  cpuHz: number;
  apu: ApuTiming;
}

/** One step of the frame counter: `at` CPU cycles after the sequence restarts, every step clocks the quarter-frame
 * units (envelopes, triangle linear counter) and `half` also the half-frame ones (length counters, sweeps). */
export interface FrameStep { at: number; half: boolean }

export interface ApuTiming {
  /** 4-step sequence: flag set at `irqAt`, `irqAt + 1` and on the wrap to 0 (three CPU cycles in a row). */
  frame4: { period: number; steps: FrameStep[]; irqAt: number };
  /** 5-step sequence: no IRQ. */
  frame5: { period: number; steps: FrameStep[] };
  /** CPU cycles between LFSR shifts, by the $400E period index. */
  noisePeriods: number[];
  /** CPU cycles per DMC output bit, by the $4010 rate index. */
  dmcPeriods: number[];
}

export const REGIONS: { ntsc: RegionTiming } = {
  // src: https://www.nesdev.org/wiki/Cycle_reference_chart (NTSC: 21.477272 MHz master, CPU /12, PPU /4)
  // src: https://www.nesdev.org/wiki/PPU_frame_timing (262 lines x 341 dots, vblank flag set on line 241,
  //      odd frames skip one dot, so 60.0988 Hz)
  ntsc: {
    masterHz: 21477272,
    cpuDivider: 12,
    ppuDivider: 4,
    scanlines: 262,
    dotsPerLine: 341,
    vblankLine: 241,
    fps: 60.0988,
    oddFrameSkip: true, // src: https://www.nesdev.org/wiki/PPU_frame_timing#Even/Odd_Frames (the 2C07 has none)
    cpuHz: 21477272 / 12, // src: https://www.nesdev.org/wiki/Cycle_reference_chart (1.789773 MHz)
    apu: {
      // src: https://www.nesdev.org/wiki/APU_Frame_Counter (step table in APU cycles, +0.5 for the PUT cycle) and
      //      docs/hardware/nes/apu.md §2. The CPU-cycle figures 7457/14913/22371/29829/37281 come from the wiki's
      //      "additional delay of one CPU cycle"; the 4-step period is 29830 and the 5-step 37282.
      frame4: {
        period: 29830,
        steps: [{ at: 7457, half: false }, { at: 14913, half: true }, { at: 22371, half: false }, { at: 29829, half: true }],
        irqAt: 29828,
      },
      frame5: {
        period: 37282,
        steps: [{ at: 7457, half: false }, { at: 14913, half: true }, { at: 22371, half: false }, { at: 37281, half: true }],
      },
      // src: https://www.nesdev.org/wiki/APU_Noise (NTSC period table), docs/hardware/nes/apu.md §6
      noisePeriods: [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068],
      // src: https://www.nesdev.org/wiki/APU_DMC (NTSC rate table), docs/hardware/nes/apu.md §7
      dmcPeriods: [428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54],
    },
  },
};
