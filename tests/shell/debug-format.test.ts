import { describe, expect, test } from 'vitest';
import { dumpRows, hex, parseHex, parseBreakpoint } from '../../src/shell/debug/format';

describe('hex', () => {
  test('pads to width and upper-cases', () => {
    expect(hex(0xab, 4)).toBe('00AB');
    expect(hex(0, 2)).toBe('00');
    expect(hex(0x1_0000, 4)).toBe('10000'); // never truncates
  });
});

describe('parseHex', () => {
  test.each([['C5F5', 0xc5f5], ['$c5f5', 0xc5f5], ['0xC5F5', 0xc5f5], ['  2 ', 2], ['0', 0]])('%j', (text, value) => {
    expect(parseHex(text)).toBe(value);
  });
  test.each([[''], ['$'], ['xyz'], ['12 34'], ['-1']])('rejects %j', (text) => {
    expect(parseHex(text)).toBeNull();
  });
});

describe('dumpRows', () => {
  test('splits into rows with the address, hex bytes and printable text', () => {
    const bytes = new Uint8Array([0x48, 0x69, 0x00, 0xff, 0x41]);
    expect(dumpRows(bytes, 0x0300, 4)).toEqual([
      { addr: 0x0300, cells: ['48', '69', '00', 'FF'], text: 'Hi..' },
      { addr: 0x0304, cells: ['41'], text: 'A' },
    ]);
  });
});

describe('parseBreakpoint', () => {
  test('exec, read and write take a 16-bit hex address', () => {
    expect(parseBreakpoint('exec', '$C5F5')).toEqual({ kind: 'exec', value: 0xc5f5 });
    expect(parseBreakpoint('write', '0002')).toEqual({ kind: 'write', value: 2 });
    expect(parseBreakpoint('read', '10000')).toBeNull(); // over 16 bits
  });
  test('a scanline is a decimal number from 0 to 261', () => {
    expect(parseBreakpoint('scanline', '241')).toEqual({ kind: 'scanline', value: 241 });
    expect(parseBreakpoint('scanline', '262')).toBeNull();
    expect(parseBreakpoint('scanline', 'ab')).toBeNull();
  });
});
