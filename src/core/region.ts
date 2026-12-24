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
  },
};
