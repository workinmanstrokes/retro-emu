// Save-state framing shared by every system. Header (11 bytes, little-endian):
//   'REMU' (4) | format version u16 | system id u8 | romId u32 | body...
import type { System } from './core';

const MAGIC = [0x52, 0x45, 0x4d, 0x55]; // "REMU"
const FORMAT_VERSION = 1;
const HEADER_SIZE = 11;
const SYSTEM_IDS: Record<System, number> = { nes: 1, snes: 2, genesis: 3 };

export type UnpackResult = { ok: true; body: Uint8Array } | { ok: false; error: string };

export function packState(system: System, romId: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER_SIZE + body.length);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint16(4, FORMAT_VERSION, true);
  out[6] = SYSTEM_IDS[system];
  view.setUint32(7, romId >>> 0, true);
  out.set(body, HEADER_SIZE);
  return out;
}

export function unpackState(data: Uint8Array, system: System, romId: number): UnpackResult {
  if (data.length < HEADER_SIZE || MAGIC.some((b, i) => data[i] !== b)) {
    return { ok: false, error: "This file isn't a save state from this app." };
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = view.getUint16(4, true);
  if (version > FORMAT_VERSION) return { ok: false, error: 'This save was made by a newer version of the app.' };
  if (version < 1) return { ok: false, error: 'This save was made by an older version of the app.' };
  if (data[6] !== SYSTEM_IDS[system]) {
    return { ok: false, error: 'This save is from a different console.' };
  }
  if (view.getUint32(7, true) !== romId >>> 0) {
    return { ok: false, error: 'This save is from a different game.' };
  }
  return { ok: true, body: data.slice(HEADER_SIZE) };
}
