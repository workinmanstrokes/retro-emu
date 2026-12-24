// Text helpers for the debug panel: hex in and out, hex-dump rows and breakpoint input. Pure, so they are unit tested.
import type { BreakKind } from '../../core/core';
import { REGIONS } from '../../core/region';

export const hex = (n: number, width: number): string => n.toString(16).toUpperCase().padStart(width, '0');

/** `C5F5`, `$C5F5` or `0xC5F5` to a number; null for anything else (empty, signs, spaces inside, non-hex). */
export function parseHex(text: string): number | null {
  const t = text.trim().replace(/^(\$|0x)/i, '');
  return /^[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : null;
}

export interface DumpRow { addr: number; cells: string[]; text: string }

/** `perRow` bytes per row: the address of its first byte, each byte as two hex digits, and the printable ASCII. */
export function dumpRows(bytes: Uint8Array, base: number, perRow: number): DumpRow[] {
  const rows: DumpRow[] = [];
  for (let i = 0; i < bytes.length; i += perRow) {
    const slice = bytes.subarray(i, i + perRow);
    rows.push({
      addr: base + i,
      cells: Array.from(slice, (b) => hex(b, 2)),
      text: Array.from(slice, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join(''),
    });
  }
  return rows;
}

/** A breakpoint from the add form: addresses are hex up to 16 bits, a scanline is decimal within the frame. */
export function parseBreakpoint(kind: BreakKind, text: string): { kind: BreakKind; value: number } | null {
  if (kind === 'scanline') {
    const t = text.trim();
    const n = /^\d+$/.test(t) ? parseInt(t, 10) : -1;
    return n >= 0 && n < REGIONS.ntsc.scanlines ? { kind, value: n } : null;
  }
  const n = parseHex(text);
  return n !== null && n <= 0xffff ? { kind, value: n } : null;
}
