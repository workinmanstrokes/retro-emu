// The APU: blargg's apu_test suite, the 440 Hz pitch check, the frame counter's $4017 rules, DMC DMA stalls,
// the mixer and save states.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { REGIONS } from '../../src/core/region';
import { Apu } from '../../src/nes/apu/apu';
import { PULSE_TABLE, TND_TABLE } from '../../src/nes/apu/mixer';
import { Noise } from '../../src/nes/apu/noise';
import { Nes } from '../../src/nes/nes';
import { ROM_DIR, buildRom, runBlargg } from './harness';

const newApu = (onIrq: (on: boolean) => void = () => {}, dmcRead: (a: number) => number = () => 0): Apu =>
  new Apu(REGIONS.ntsc, dmcRead, onIrq);
const run = (apu: Apu, cycles: number): void => { for (let i = 0; i < cycles; i++) apu.tick(); };

describe('apu_test (blargg)', () => {
  const dir = 'apu_test/rom_singles';
  for (const f of readdirSync(join(ROM_DIR, dir)).filter((n) => n.endsWith('.nes')).sort()) {
    test(f, () => {
      const r = runBlargg(`${dir}/${f}`);
      expect(r, r.text).toMatchObject({ status: 0 });
    }, 60_000);
  }
});

describe('pulse pitch', () => {
  test('period 253 at 48 kHz is 440 Hz +-1 (zero crossings over 1 s)', () => {
    const apu = newApu();
    apu.setSampleRate(48000);
    apu.cpuWrite(0x4015, 0x01);
    apu.cpuWrite(0x4000, 0xbf); // 50% duty, halt, constant volume 15
    apu.cpuWrite(0x4002, 253 & 0xff);
    apu.cpuWrite(0x4003, (253 >> 8) | 0x08); // length index 1 (254), also halted
    const cpuHz = Math.round(REGIONS.ntsc.masterHz / REGIONS.ntsc.cpuDivider);
    const out = new Float32Array(48000 + 64);
    let n = 0;
    const chunk = new Float32Array(4096);
    for (let c = 0; c < cpuHz; c += 1000) {
      run(apu, 1000);
      let got: number;
      while ((got = apu.drain(chunk)) > 0) { out.set(chunk.subarray(0, got), n); n += got; }
    }
    expect(n).toBeGreaterThan(47000);
    let rising = 0;
    for (let i = 1; i < n; i++) if (out[i - 1] <= 0 && out[i] > 0) rising++;
    const hz = rising * (48000 / n);
    expect(Math.abs(hz - 440)).toBeLessThanOrEqual(1);
  });
});

describe('mixer', () => {
  test('lookup tables follow the NESdev non-linear formulas', () => {
    expect(PULSE_TABLE[0]).toBe(0);
    expect(TND_TABLE[0]).toBe(0);
    expect(PULSE_TABLE[30]).toBeCloseTo(95.52 / (8128 / 30 + 100), 5);
    expect(TND_TABLE[202]).toBeCloseTo(163.67 / (24329 / 202 + 100), 5);
    expect(PULSE_TABLE[30]).toBeLessThan(2 * PULSE_TABLE[15]);
  });
});

describe('frame counter', () => {
  const lenStatus = (apu: Apu): number => apu.cpuRead(0x4015) & 1;
  // Length 2 (index 3) needs two half-frame clocks to reach 0, and the status bit shows it exactly when it does.
  for (const [slow, delay] of [[false, 3], [true, 4]] as const) {
    test(`5-step mode: the immediate half-frame clock lands when the ${delay}-cycle $4017 delay ends, not at write time`, () => {
      const apu = newApu();
      apu.cpuWrite(0x4015, 1);
      apu.cpuWrite(0x4000, 0x00); // not halted
      apu.cpuWrite(0x4003, 0x18); // length index 3 -> 2
      apu.cpuWrite(0x4017, 0x80, slow);
      run(apu, delay - 1);
      expect(lenStatus(apu)).toBe(1);
      run(apu, 1); // the delay ends: first clock, 2 -> 1
      expect(lenStatus(apu)).toBe(1);
      apu.cpuWrite(0x4017, 0x80, slow); // a clock at write time would take it to 0 right here
      expect(lenStatus(apu)).toBe(1);
      run(apu, delay - 1);
      expect(lenStatus(apu)).toBe(1);
      run(apu, 1); // the second delay ends: second clock, 1 -> 0
      expect(lenStatus(apu)).toBe(0);
    });
  }

  test('the new mode only takes effect after the delay: the old 4-step sequence still sets its IRQ inside it', () => {
    const apu = newApu();
    run(apu, 29826); // 2 cycles before the 4-step flag (cycle 29828)
    apu.cpuWrite(0x4017, 0x80); // asks for 5-step, which never sets the flag
    run(apu, 2);
    expect(apu.cpuRead(0x4015) & 0x40).toBe(0x40); // set by the old sequence at 29828, inside the 3-cycle delay
    const apu2 = newApu();
    run(apu2, 29826);
    apu2.cpuWrite(0x4017, 0x80);
    run(apu2, 60000);
    apu2.cpuRead(0x4015);
    run(apu2, 60000);
    expect(apu2.cpuRead(0x4015) & 0x40).toBe(0); // and once the delay is over it is 5-step
  });

  test('a soft reset keeps the $4017 mode (5-step stays 5-step: no frame IRQ ever)', () => {
    const apu = newApu();
    apu.cpuWrite(0x4017, 0x80);
    run(apu, 10);
    apu.softReset();
    run(apu, 100000);
    expect(apu.cpuRead(0x4015) & 0x40).toBe(0);
    const apu2 = newApu();
    apu2.cpuWrite(0x4017, 0x00);
    apu2.softReset();
    run(apu2, 100000);
    expect(apu2.cpuRead(0x4015) & 0x40).toBe(0x40);
  });

  test('power-up is 4-step with IRQ enabled; the line follows the flag', () => {
    const edges: boolean[] = [];
    const apu = newApu((on) => edges.push(on));
    run(apu, 30000);
    expect(edges).toEqual([true]);
    apu.cpuRead(0x4015);
    expect(edges).toEqual([true, false]);
  });

  test('region timing carries the frame-counter, noise and DMC tables', () => {
    expect(REGIONS.ntsc.apu.noisePeriods).toHaveLength(16);
    expect(REGIONS.ntsc.apu.dmcPeriods).toHaveLength(16);
    expect(REGIONS.ntsc.apu.frame4.period).toBe(29830);
    expect(REGIONS.ntsc.apu.frame5.period).toBe(37282);
  });
});

describe('noise timer', () => {
  test('shifts exactly every `period` CPU cycles (table index 0 and 4)', () => {
    for (const idx of [0, 4]) {
      const noise = new Noise(REGIONS.ntsc.apu.noisePeriods);
      noise.write(2, idx);
      const seen: number[] = [];
      let last = noise.lfsr;
      for (let cycle = 1; cycle <= 400 && seen.length < 4; cycle++) {
        noise.clockTimer();
        if (noise.lfsr !== last) { seen.push(cycle); last = noise.lfsr; }
      }
      const period = REGIONS.ntsc.apu.noisePeriods[idx];
      expect(seen[1] - seen[0]).toBe(period);
      expect(seen[2] - seen[1]).toBe(period);
      expect(seen[3] - seen[2]).toBe(period);
    }
  });
});

describe('DMC', () => {
  test('reads the sample from $C000+, wraps $FFFF to $8000, raises the IRQ at the end and not when looping', () => {
    const addrs: number[] = [];
    let irq = false;
    const apu = newApu((on) => { irq = on; }, (a) => { addrs.push(a); return 0xaa; });
    const feed = (): void => { while (apu.dmcDmaPending) apu.dmcFetch(); };
    apu.cpuWrite(0x4017, 0x40); // keep the frame IRQ out of it
    apu.cpuWrite(0x4010, 0x8f); // IRQ on, no loop, fastest rate (54)
    apu.cpuWrite(0x4012, 0xff); // $C000 + 255*64 = $FFC0
    apu.cpuWrite(0x4013, 0x05); // 5*16+1 = 81 bytes: 64 of them reach $FFFF, then it wraps
    apu.cpuWrite(0x4015, 0x10);
    for (let i = 0; i < 81 * 600 && !irq; i++) { apu.tick(); feed(); }
    expect(addrs).toHaveLength(81);
    expect(addrs[0]).toBe(0xffc0);
    expect(addrs[63]).toBe(0xffff);
    expect(addrs[64]).toBe(0x8000); // wrapped
    expect(irq).toBe(true);
    expect(apu.cpuRead(0x4015) & 0x80).toBe(0x80);
    apu.cpuWrite(0x4015, 0x00);
    expect(irq).toBe(false);
  });

  test('a looped sample restarts and never raises the IRQ', () => {
    let irq = false, fetched = 0;
    const apu = newApu((on) => { irq = on; }, () => { fetched++; return 0x55; });
    apu.cpuWrite(0x4017, 0x40);
    apu.cpuWrite(0x4010, 0xcf); // IRQ enable + loop, rate 15
    apu.cpuWrite(0x4013, 0x00); // 1 byte
    apu.cpuWrite(0x4015, 0x10);
    for (let i = 0; i < 20000; i++) { apu.tick(); while (apu.dmcDmaPending) apu.dmcFetch(); }
    expect(fetched).toBeGreaterThan(30);
    expect(irq).toBe(false);
    expect(apu.cpuRead(0x4015) & 0x90).toBe(0x10);
  });

  test('every DMC byte stalls the CPU 3 or 4 cycles, and only on a read', () => {
    // CPU loop at $8000 (JMP $8000); the sample lives at $C000+, where the CPU never reads.
    const nes = new Nes();
    const prg = [
      0xa9, 0x0f, 0x8d, 0x10, 0x40, //  LDA #$0F; STA $4010   (rate 15, no loop, no IRQ)
      0xa9, 0x00, 0x8d, 0x12, 0x40, //  LDA #0;  STA $4012    ($C000)
      0xa9, 0x08, 0x8d, 0x13, 0x40, //  LDA #8;  STA $4013    (129 bytes)
      0xa9, 0x10, 0x8d, 0x15, 0x40, //  LDA #$10; STA $4015
      0x4c, 0x14, 0x80, //  loop: JMP $8014
    ];
    expect(nes.load(buildRom({ prg })).ok).toBe(true);
    let fetched = 0;
    const m = nes.bus.mapper!;
    const read = m.cpuRead.bind(m);
    m.cpuRead = (a: number): number => { if (a >= 0xc000) fetched++; return read(a); };
    const start = nes.bus.cycles, cpuStart = nes.cpu.cycles;
    while (nes.bus.cycles - start < 129 * 8 * 54 + 2000) nes.cpu.step();
    expect(fetched).toBe(129);
    const stolen = (nes.bus.cycles - start) - (nes.cpu.cycles - cpuStart);
    expect(stolen).toBeGreaterThanOrEqual(129 * 3);
    expect(stolen).toBeLessThanOrEqual(129 * 4);
  });
});

describe('save state', () => {
  test('serialize/deserialize round-trips and the restored APU behaves the same', () => {
    const a = newApu();
    a.setSampleRate(44100);
    a.cpuWrite(0x4015, 0x1f);
    a.cpuWrite(0x4000, 0x5f); a.cpuWrite(0x4002, 0x80); a.cpuWrite(0x4003, 0x10);
    a.cpuWrite(0x4008, 0xff); a.cpuWrite(0x400a, 0x40); a.cpuWrite(0x400b, 0x08);
    a.cpuWrite(0x400c, 0x3f); a.cpuWrite(0x400e, 0x04); a.cpuWrite(0x400f, 0x08);
    a.cpuWrite(0x4010, 0x45); a.cpuWrite(0x4013, 0x05);
    run(a, 12345);
    const s = a.serialize();
    const b = newApu();
    b.deserialize(s);
    expect(b.serialize()).toEqual(s);
    run(a, 5000); run(b, 5000);
    expect(b.serialize()).toEqual(a.serialize());
    expect(() => b.deserialize(new Uint8Array(3))).toThrow();
  });

  test('a whole Nes save state carries the APU', () => {
    const nes = new Nes();
    nes.load(buildRom({ prg: [0xa9, 0x01, 0x8d, 0x15, 0x40, 0xa9, 0x3f, 0x8d, 0x00, 0x40, 0x4c, 0x0a, 0x80] }));
    for (let i = 0; i < 5; i++) nes.runFrame();
    const s = nes.saveState();
    const before = nes.bus.apu.serialize();
    for (let i = 0; i < 5; i++) nes.runFrame();
    expect(nes.loadState(s).ok).toBe(true);
    expect(nes.bus.apu.serialize()).toEqual(before);
  });
});

describe('quiet-cycle skipping', () => {
  test('gives exactly the same state and samples as ticking every cycle, under random register traffic', () => {
    let seed = 12345;
    const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const regs = [0x4000, 0x4001, 0x4002, 0x4003, 0x4004, 0x4005, 0x4006, 0x4007, 0x4008, 0x400a, 0x400b, 0x400c, 0x400e, 0x400f, 0x4010, 0x4011, 0x4012, 0x4013, 0x4015, 0x4017];
    for (let round = 0; round < 6; round++) {
      const mk = (look: boolean): Apu => { const a = newApu(() => {}, (x) => x & 0xff); a.lookahead = look; a.setSampleRate(44100); return a; };
      const fast = mk(true), slow = mk(false);
      const fa = new Float32Array(8192), sa = new Float32Array(8192);
      for (let op = 0; op < 400; op++) {
        const n = rnd(4) === 0 ? rnd(40000) : rnd(300);
        for (let i = 0; i < n; i++) { fast.tick(); slow.tick(); while (fast.dmcDmaPending) fast.dmcFetch(); while (slow.dmcDmaPending) slow.dmcFetch(); }
        const r = regs[rnd(regs.length)], v = rnd(256), g = rnd(2) === 0;
        if (r === 0x4015 && rnd(3) > 0) { fast.cpuWrite(r, 0x1f, g); slow.cpuWrite(r, 0x1f, g); } else { fast.cpuWrite(r, v, g); slow.cpuWrite(r, v, g); }
        if (rnd(5) === 0) expect(fast.cpuRead(0x4015)).toBe(slow.cpuRead(0x4015));
        if (op % 20 === 0) {
          expect(fast.serialize()).toEqual(slow.serialize());
          const nf = fast.drain(fa), ns = slow.drain(sa);
          expect(nf).toBe(ns);
          for (let i = 0; i < nf; i++) expect(Math.abs(fa[i] - sa[i])).toBeLessThan(1e-5); // run vs per-cycle float sums differ in the last bits
        }
      }
    }
  }, 60_000);
});

describe('audio out', () => {
  test('Nes.drainAudio produces about one frame of samples per runFrame at the set rate', () => {
    const nes = new Nes();
    nes.load(buildRom({ prg: [0x4c, 0x00, 0x80] }));
    nes.setSampleRate(48000);
    nes.runFrame(); // the first frame may start mid-way
    const out = new Float32Array(4096);
    nes.drainAudio(out);
    nes.runFrame();
    const n = nes.drainAudio(out);
    expect(Math.abs(n - 48000 / REGIONS.ntsc.fps)).toBeLessThan(4);
  });
});
