// Console-agnostic interfaces. The shell talks only to `Core`; each system implements it.

export type System = 'nes' | 'snes' | 'genesis';
export type LoadResult = { ok: true; title: string; detail: string } | { ok: false; error: string };
export interface Halt { pc: number; opcode: number; message: string } // message is ready to show the player
export interface Frame { width: number; height: number; pixels: Uint32Array } // ABGR, for ImageData

export interface Core {
  readonly system: System;
  load(rom: Uint8Array): LoadResult;
  reset(hard: boolean): void;
  runFrame(): void;
  /** Non-null once the CPU has stopped (e.g. an undefined opcode); runFrame does nothing until reset or load. */
  halted(): Halt | null;
  frame(): Frame;
  setSampleRate(hz: number): void;
  drainAudio(out: Float32Array): number; // mono samples written
  setButtons(port: 0 | 1, mask: number): void;
  /** Returns bytes framed by `packState` (src/core/state.ts). */
  saveState(): Uint8Array;
  /** Validates with `unpackState`; refuses a save from another game, system or newer version. */
  loadState(data: Uint8Array): LoadResult;
  batteryRam(): Uint8Array | null;
  loadBatteryRam(data: Uint8Array): void;
  romId(): number; // crc32 of the ROM payload
  readonly debug?: Debug;
}

export interface CpuView { name: string; regs: Record<string, number>; flags: string; cycles: number }

export interface Debug {
  cpus(): CpuView[];
  disassemble(cpu: string, addr: number, count: number): { addr: number; bytes: number[]; text: string }[];
  step(): void;
  stepFrame(): void;
  setBreakpoints(bps: { kind: 'exec' | 'read' | 'write' | 'scanline'; value: number }[]): void;
  hitBreakpoint(): boolean; // runFrame stops early when true
  memorySpaces(): string[];
  readMemory(space: string, addr: number, len: number): Uint8Array;
  writeMemory(space: string, addr: number, bytes: Uint8Array): void;
  video(): Record<string, Frame>; // e.g. 'patterns', 'nametables', 'sprites', 'palette'
  audio(): { name: string; state: Record<string, number>; wave: Float32Array }[];
  trace(on: boolean): void;
  traceLines(): string[];
}
