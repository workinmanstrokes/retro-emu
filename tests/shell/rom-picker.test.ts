import { describe, expect, test } from 'vitest';
import { NOT_NES_MESSAGE } from '../../src/nes/cartridge';
import { MAX_ROM_BYTES, READ_FAILED_MESSAGE, readRomFile } from '../../src/shell/rom-picker';
import type { Notice } from '../../src/shell/session';

const header = [0x4e, 0x45, 0x53, 0x1a];
function fakeFile(name: string, bytes: number[], size = bytes.length, failing = false) {
  const reads: number[] = [];
  const make = (b: number[]) => ({
    arrayBuffer: async () => {
      reads.push(b.length);
      if (failing) throw new DOMException('not readable', 'NotReadableError');
      return Uint8Array.from(b).buffer;
    },
  });
  return { name, size, reads, ...make(bytes), slice: (a: number, z: number) => make(bytes.slice(a, z)) };
}
const run = async (f: ReturnType<typeof fakeFile>) => {
  const got: string[] = [], notices: Notice[] = [];
  await readRomFile(f, (n) => got.push(n), (n) => notices.push(n));
  return { got, notices };
};

describe('ROM picker file reading', () => {
  test('a file that cannot be read (cloud file not on the phone) shows the cloud toast', async () => {
    const { got, notices } = await run(fakeFile('a.nes', [...header, 1, 2], 6, true));
    expect(got).toEqual([]);
    expect(notices).toEqual([{ kind: 'error', text: READ_FAILED_MESSAGE }]);
    expect(READ_FAILED_MESSAGE).toBe("Couldn't read that file. If it's in the cloud, download it to the phone first.");
  });

  test('a file over 8 MB is refused with the not-an-NES-ROM message before anything is read', async () => {
    const f = fakeFile('movie.mp4', header, MAX_ROM_BYTES + 1);
    const { got, notices } = await run(f);
    expect(got).toEqual([]);
    expect(notices).toEqual([{ kind: 'error', text: NOT_NES_MESSAGE }]);
    expect(f.reads).toEqual([]);
  });

  test('a small file without the iNES header is refused after reading only the header', async () => {
    const f = fakeFile('notes.txt', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    const { got, notices } = await run(f);
    expect(got).toEqual([]);
    expect(notices).toEqual([{ kind: 'error', text: NOT_NES_MESSAGE }]);
    expect(f.reads).toEqual([16]);
  });

  test('a real ROM is read whole and passed on, with no notice', async () => {
    const bytes = [...header, ...new Array(28).fill(7)];
    const f = fakeFile('g.nes', bytes);
    let seen: Uint8Array | null = null;
    const notices: Notice[] = [];
    await readRomFile(f, (_n, b) => { seen = b; }, (n) => notices.push(n));
    expect(Array.from(seen!)).toEqual(bytes);
    expect(notices).toEqual([]);
  });
});
