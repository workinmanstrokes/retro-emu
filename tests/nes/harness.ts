// Test helpers: synthetic ROM builders, a blargg-protocol runner and a screen reader.
// src: blargg's test readme ("Output at $6000"): status at $6000 ($80 running, $81 wants a reset in >=100 ms,
//      $00-$7F finished), signature $DE $B0 $61 at $6001-$6003, zero-terminated text from $6004.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Mirroring } from '../../src/nes/cartridge';
import type { Mapper } from '../../src/nes/mappers/mapper';
import { Nes } from '../../src/nes/nes';
import type { Ppu } from '../../src/nes/ppu/ppu';

export const ROM_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'roms', 'cache', 'nes-test-roms');

export interface RomOptions {
  prgUnits?: number; // 16 KB units
  chrUnits?: number; // 8 KB units
  mapper?: number;
  flags6?: number; // extra flag bits (mirroring, battery, trainer, four-screen)
  byte7?: number;
  tail?: number[]; // header bytes 8-15
  prg?: number[]; // bytes placed at $8000 (and the vectors point there unless `vectors` says otherwise)
  trainer?: boolean;
  vectors?: { nmi?: number; reset?: number; irq?: number };
}

/** A header plus enough zeroed PRG/CHR to be a complete file. */
export function buildRom(o: RomOptions = {}): Uint8Array {
  const prgUnits = o.prgUnits ?? 1, chrUnits = o.chrUnits ?? 1, mapper = o.mapper ?? 0;
  const header = new Uint8Array(16);
  header.set([0x4e, 0x45, 0x53, 0x1a, prgUnits, chrUnits]);
  header[6] = ((mapper & 0x0f) << 4) | (o.flags6 ?? 0) | (o.trainer ? 4 : 0);
  header[7] = (mapper & 0xf0) | (o.byte7 ?? 0);
  if (o.tail) header.set(o.tail, 8);
  const trainer = new Uint8Array(o.trainer ? 512 : 0).fill(0x77);
  const prg = new Uint8Array(prgUnits * 16384);
  prg.set(o.prg ?? [0x4c, 0x00, 0x80]); // JMP $8000
  const end = prg.length;
  const v = o.vectors ?? {};
  prg.set([v.nmi ?? 0x8000, v.reset ?? 0x8000, v.irq ?? 0x8000].flatMap((a) => [a & 0xff, a >> 8]), end - 6);
  const chr = new Uint8Array(chrUnits * 8192).fill(0x5a);
  const out = new Uint8Array(16 + trainer.length + prg.length + chr.length);
  out.set(header);
  out.set(trainer, 16);
  out.set(prg, 16 + trainer.length);
  out.set(chr, 16 + trainer.length + prg.length);
  return out;
}

export const romWithMapper = (mapper: number): Uint8Array => buildRom({ mapper });
/** A header that promises `prgUnits` x 16 KB and `chrUnits` x 8 KB; slice it to make a truncated file. */
export const headerSaying = (prgUnits: number, chrUnits: number): Uint8Array => buildRom({ prgUnits, chrUnits });

export function loadTestRom(file: string, patch?: (rom: Uint8Array) => void): Uint8Array {
  const rom = new Uint8Array(readFileSync(join(ROM_DIR, file)));
  patch?.(rom);
  return rom;
}

export interface BlarggResult { status: number; text: string }

/** Runs a blargg ROM until it reports a result. Status 0x80 with a "timed out" note means it never finished;
 * 0xFF means the CPU halted on an undefined opcode. */
export function runBlargg(file: string, maxFrames = 3600, patch?: (rom: Uint8Array) => void): BlarggResult {
  const nes = new Nes();
  const loaded = nes.load(loadTestRom(file, patch));
  if (!loaded.ok) return { status: 0xff, text: `load failed: ${loaded.error}` };
  const text = (): string => {
    let s = '';
    for (let a = 0x6004; a < 0x7000; a++) {
      const c = nes.peek(a);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  let resetAt = -1;
  let awaitingRestart = false;
  for (let f = 0; f < maxFrames; f++) {
    nes.runFrame();
    if (nes.halted()) return { status: 0xff, text: `halted: ${nes.halted()!.message}\n${text()}` };
    if (nes.peek(0x6001) !== 0xde || nes.peek(0x6002) !== 0xb0 || nes.peek(0x6003) !== 0x61) continue;
    const status = nes.peek(0x6000);
    if (awaitingRestart) { // the old $81 is still in RAM until the test starts again
      if (status === 0x80) awaitingRestart = false;
      continue;
    }
    if (status === 0x81) {
      if (resetAt < 0) resetAt = f + 6; // "delayed by at least 100 ms"
      if (f >= resetAt) { nes.reset(false); resetAt = -1; awaitingRestart = true; }
    } else if (status < 0x80) {
      return { status, text: text() };
    }
  }
  return { status: 0x80, text: `timed out after ${maxFrames} frames\n${text()}` };
}

/** Nametable $2000 read as ASCII tile indices, one line per row, trailing blanks trimmed.
 * For the 2005-era tests that only report on screen. */
export function screenText(nes: Nes): string {
  const rows: string[] = [];
  for (let y = 0; y < 30; y++) {
    let line = '';
    for (let x = 0; x < 32; x++) {
      const t = nes.peekPpu(0x2000 + y * 32 + x);
      line += t >= 0x20 && t < 0x7f ? String.fromCharCode(t) : ' ';
    }
    rows.push(line.trimEnd());
  }
  while (rows.length && rows[rows.length - 1] === '') rows.pop();
  return rows.join('\n');
}

// ---- PPU unit-test helpers ------------------------------------------------------------------------------

/** 8 KB of CHR-RAM, vertical mirroring, and a log of A12 notifications. */
export class TestMapper implements Mapper {
  chr = new Uint8Array(0x2000);
  a12: number[] = [];
  mirror: Mirroring = 'v';
  cpuRead(): number { return -1; }
  cpuWrite(): void {}
  ppuRead(a: number): number { return this.chr[a & 0x1fff]; }
  ppuWrite(a: number, v: number): void { this.chr[a & 0x1fff] = v; }
  mirroring(): Mirroring { return this.mirror; }
  irqLine(): boolean { return false; }
  onPpuA12(a: number): void { if (this.a12.length < 64) this.a12.push(a); }
  batteryRam(): Uint8Array | null { return null; }
  serialize(): Uint8Array { return new Uint8Array(0); }
  deserialize(): void {}
}

/** $2006 twice: v = t = a. */
export const setAddr = (p: Ppu, a: number): void => { p.cpuWrite(6, a >> 8); p.cpuWrite(6, a & 0xff); };

/** $2007 writes from `a` on (PPUCTRL increment must be 1). */
export function poke(p: Ppu, a: number, ...bytes: number[]): void {
  setAddr(p, a);
  for (const b of bytes) p.cpuWrite(7, b);
}

/** Runs to the end of the next complete frame (the first may start mid-frame), leaving the beam at (0, 0). */
export function renderFrame(p: Ppu): void {
  for (let i = 0; i < 2; i++) { p.frameReady = false; while (!p.frameReady) p.tick(); }
}

/** Ticks until the beam is at (line, dot). */
export function runTo(p: Ppu, line: number, dot: number): void {
  while (p.line !== line || p.dot !== dot) p.tick();
}
