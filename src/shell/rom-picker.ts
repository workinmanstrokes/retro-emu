// Getting a ROM file from the player: a file chooser (any file type, so phones do not grey files out) and,
// on desktop, drag and drop. A file is checked before it is read whole: nothing near an NES ROM's size is
// refused, and a file that cannot be read (a cloud file not yet on the phone) is explained.
import { NOT_NES_MESSAGE } from '../nes/cartridge';
import type { Notice } from './session';

export type FileHandler = (name: string, bytes: Uint8Array) => void;
export const MAX_ROM_BYTES = 8 * 1024 * 1024; // the biggest NES carts are well under 1 MB
export const READ_FAILED_MESSAGE = "Couldn't read that file. If it's in the cloud, download it to the phone first.";
const HEADER = 16;

interface Readable { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer>; slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } }

export async function readRomFile(file: Readable, onFile: FileHandler, notify: (n: Notice) => void): Promise<void> {
  if (file.size > MAX_ROM_BYTES) return notify({ kind: 'error', text: NOT_NES_MESSAGE });
  let bytes: Uint8Array;
  try {
    if (file.size > HEADER) { // look at the 16-byte header first so a wrong file is not read whole
      const head = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
      if (head[0] !== 0x4e || head[1] !== 0x45 || head[2] !== 0x53 || head[3] !== 0x1a) return notify({ kind: 'error', text: NOT_NES_MESSAGE });
    }
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return notify({ kind: 'error', text: READ_FAILED_MESSAGE });
  }
  onFile(file.name, bytes);
}

export function createRomPicker(onFile: FileHandler, notify: (n: Notice) => void): { open(): void; input: HTMLInputElement } {
  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'rom-input';
  input.hidden = true;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = ''; // picking the same file twice must still fire
    if (file) void readRomFile(file, onFile, notify);
  });
  document.body.append(input);
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) void readRomFile(file, onFile, notify);
  });
  return { open: () => input.click(), input };
}
