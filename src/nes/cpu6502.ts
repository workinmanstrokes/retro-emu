// The 2A03's 6502 core (no decimal mode), cycle-exact: every cycle is exactly one
// bus access, in hardware order, so dummy reads and dummy writes happen too.
// src: docs/hardware/nes/cpu-6502.md (§1 registers, §2 flags, §3 modes, §4 cycles, §5 interrupts)
// src: https://www.nesdev.org/6502_cpu.txt ("Instruction timing": per-cycle bus activity)
// src: https://www.nesdev.org/wiki/CPU_interrupts
import { Mode, MODE_OF, Op, OP_OF } from './cpu-tables';

export interface CpuBus {
  read(addr: number): number;
  write(addr: number, v: number): void;
}

// Flag bits. Bits 4 (B) and 5 are not real registers: `p` keeps bit 5 set and B
// clear; B only appears in the pushed byte.
// src: https://www.nesdev.org/wiki/Status_flags#The_B_flag
const C = 0x01, Z = 0x02, I = 0x04, V = 0x40, N = 0x80;
const B = 0x10, U = 0x20;

const VEC_NMI = 0xfffa, VEC_RESET = 0xfffc, VEC_IRQ = 0xfffe; // src: https://www.nesdev.org/wiki/CPU_interrupts
const STATE_SIZE = 16;

export class Cpu6502 {
  a = 0;
  x = 0;
  y = 0;
  s = 0; // reset() drops this by 3 to the power-up $FD
  pc = 0;
  p = U | I;
  cycles = 0;

  private nmiEdge = false; // latched falling edge on /NMI, cleared when the NMI is taken
  private irqLine = false; // /IRQ held low (level)
  private poll = false; // interrupt wanted, sampled at the end of the latest cycle
  private prevPoll = false; // the same, one cycle earlier

  constructor(private bus: CpuBus) {}

  /** Puts another bus between the CPU and the machine (the debugger watches reads and writes this way, so the
   * normal path pays nothing for it); returns the one it replaced. */
  swapBus(bus: CpuBus): CpuBus {
    const old = this.bus;
    this.bus = bus;
    return old;
  }

  // ---- bus access: one call = one CPU cycle --------------------------------
  // Interrupt lines are sampled after every cycle; an instruction acts on the
  // sample from its second-to-last cycle (prevPoll after its last access).
  // src: https://www.nesdev.org/wiki/CPU_interrupts#Detecting_an_interrupt
  private r(addr: number): number {
    const v = this.bus.read(addr);
    this.cycles++;
    this.prevPoll = this.poll;
    this.poll = this.nmiEdge || (this.irqLine && (this.p & I) === 0);
    return v;
  }

  private w(addr: number, v: number): void {
    this.bus.write(addr, v);
    this.cycles++;
    this.prevPoll = this.poll;
    this.poll = this.nmiEdge || (this.irqLine && (this.p & I) === 0);
  }

  private fetch(): number {
    const v = this.r(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }

  private push(v: number): void {
    this.w(0x100 | this.s, v);
    this.s = (this.s - 1) & 0xff;
  }

  /** Pull, for the cycle after the dummy stack read that already happened. */
  private pull(): number {
    this.s = (this.s + 1) & 0xff;
    return this.r(0x100 | this.s);
  }

  // ---- public interface ----------------------------------------------------

  /** The reset sequence: 7 cycles shaped like BRK with the three pushes turned
   * into reads (S still drops by 3), then I set and PC loaded from $FFFC.
   * src: https://www.nesdev.org/wiki/CPU_power_up_state, docs/hardware/nes/cpu-6502.md §5 */
  reset(): void {
    this.r(this.pc);
    this.r(this.pc);
    for (let i = 0; i < 3; i++) {
      this.r(0x100 | this.s);
      this.s = (this.s - 1) & 0xff;
    }
    const lo = this.r(VEC_RESET);
    this.p |= I;
    this.pc = lo | (this.r(VEC_RESET + 1) << 8);
    this.nmiEdge = false;
    this.poll = this.prevPoll = false;
  }

  /** A falling edge on /NMI (the PPU calls this when vblank NMI fires). */
  nmi(): void {
    this.nmiEdge = true;
  }

  /** The /IRQ level: true while any source holds the line asserted. */
  irq(line: boolean): void {
    this.irqLine = line;
  }

  /** Runs one instruction, or the interrupt sequence if one was polled. */
  step(): number {
    const start = this.cycles;
    if (this.prevPoll) {
      this.interrupt(false);
      return this.cycles - start;
    }
    const opcode = this.fetch();
    const mode = MODE_OF[opcode];
    switch (OP_OF[opcode]) {
      // loads and ALU reads
      case Op.LDA: this.a = this.zn(this.r(this.ea(mode, false))); break;
      case Op.LDX: this.x = this.zn(this.r(this.ea(mode, false))); break;
      case Op.LDY: this.y = this.zn(this.r(this.ea(mode, false))); break;
      case Op.AND: this.a = this.zn(this.a & this.r(this.ea(mode, false))); break;
      case Op.ORA: this.a = this.zn(this.a | this.r(this.ea(mode, false))); break;
      case Op.EOR: this.a = this.zn(this.a ^ this.r(this.ea(mode, false))); break;
      case Op.ADC: this.adc(this.r(this.ea(mode, false))); break;
      case Op.SBC: this.adc(this.r(this.ea(mode, false)) ^ 0xff); break; // src: https://www.nesdev.org/wiki/Instruction_reference#SBC
      case Op.CMP: this.compare(this.a, this.r(this.ea(mode, false))); break;
      case Op.CPX: this.compare(this.x, this.r(this.ea(mode, false))); break;
      case Op.CPY: this.compare(this.y, this.r(this.ea(mode, false))); break;
      case Op.BIT: {
        // src: https://www.nesdev.org/wiki/Instruction_reference#BIT
        const v = this.r(this.ea(mode, false));
        this.p = (this.p & ~(N | V | Z)) | (v & (N | V)) | ((this.a & v) === 0 ? Z : 0);
        break;
      }
      // stores (indexed modes always take the fix-up cycle)
      case Op.STA: this.w(this.ea(mode, true), this.a); break;
      case Op.STX: this.w(this.ea(mode, true), this.x); break;
      case Op.STY: this.w(this.ea(mode, true), this.y); break;
      // read-modify-write: read, write the old value back, write the new value
      // src: docs/hardware/nes/cpu-6502.md §4; https://www.nesdev.org/wiki/MMC1#Consecutive-cycle_writes
      case Op.ASL:
        if (mode === Mode.ACC) { this.r(this.pc); this.a = this.asl(this.a); } else this.rmw(mode, Op.ASL);
        break;
      case Op.LSR:
        if (mode === Mode.ACC) { this.r(this.pc); this.a = this.lsr(this.a); } else this.rmw(mode, Op.LSR);
        break;
      case Op.ROL:
        if (mode === Mode.ACC) { this.r(this.pc); this.a = this.rol(this.a); } else this.rmw(mode, Op.ROL);
        break;
      case Op.ROR:
        if (mode === Mode.ACC) { this.r(this.pc); this.a = this.ror(this.a); } else this.rmw(mode, Op.ROR);
        break;
      case Op.INC: this.rmw(mode, Op.INC); break;
      case Op.DEC: this.rmw(mode, Op.DEC); break;
      // unofficial RMW: the official RMW, then an ALU op on the new value.
      // src: https://www.nesdev.org/wiki/Programming_with_unofficial_opcodes ("RMW instructions"), docs/hardware/nes/cpu-6502.md §6
      case Op.SLO: this.rmw(mode, Op.SLO); break;
      case Op.RLA: this.rmw(mode, Op.RLA); break;
      case Op.SRE: this.rmw(mode, Op.SRE); break;
      case Op.RRA: this.rmw(mode, Op.RRA); break;
      case Op.DCP: this.rmw(mode, Op.DCP); break;
      case Op.ISC: this.rmw(mode, Op.ISC); break;
      // unofficial loads, stores and combined immediates.
      // src: https://www.nesdev.org/wiki/Programming_with_unofficial_opcodes, https://www.nesdev.org/6502_cpu.txt
      case Op.LAX: this.a = this.x = this.zn(this.r(this.ea(mode, false))); break;
      case Op.SAX: this.w(this.ea(mode, true), this.a & this.x); break; // no flags
      case Op.LXA: // analog-dependent: the "magic" ORed into A varies by chip. $FF is what blargg's
        // instr_test-v5 03-immediate checks (the SingleStepTests vectors were recorded with $EE).
        this.a = this.x = this.zn((this.a | 0xff) & this.r(this.ea(mode, false)));
        break;
      // XAA #imm: A = (A | magic) & X & imm; the magic varies by chip, $FF here (as for LXA), so A = X & imm.
      // src: https://www.nesdev.org/wiki/CPU_unofficial_opcodes (XAA / ANE)
      case Op.XAA: this.a = this.zn(this.x & this.r(this.ea(mode, false))); break;
      // AHX (SHA): store A & X & (H + 1), as SHX/SHY do. (ind),Y reads its pointer, abs,Y its operand.
      case Op.AHX:
        if (mode === Mode.IZY) { const d = this.fetch(); const lo = this.r(d); this.shWrite(lo, this.r((d + 1) & 0xff), this.y, this.a & this.x); }
        else this.shStore(this.a & this.x, this.y);
        break;
      case Op.TAS: this.s = this.a & this.x; this.shStore(this.s, this.y); break; // S = A & X, then store S & (H + 1)
      case Op.SHY: this.shStore(this.y, this.x); break;
      case Op.SHX: this.shStore(this.x, this.y); break;
      case Op.LAS: { // A = X = S = memory AND S
        const v = this.r(this.ea(mode, false)) & this.s;
        this.a = this.x = this.s = this.zn(v);
        break;
      }
      case Op.ANC: // AND, then C = N
        this.a = this.zn(this.a & this.r(this.ea(mode, false)));
        this.p = (this.p & ~C) | (this.a >> 7);
        break;
      case Op.ALR: this.a = this.lsr(this.a & this.r(this.ea(mode, false))); break; // AND, then LSR A
      case Op.ARR: { // AND, then ROR A; C = bit 6, V = bit 6 xor bit 5 (binary mode)
        const v = this.a & this.r(this.ea(mode, false));
        this.a = this.zn((v >> 1) | ((this.p & C) << 7));
        this.p = (this.p & ~(C | V)) | ((this.a >> 6) & 1) | (((this.a >> 6) ^ (this.a >> 5)) & 1 ? V : 0);
        break;
      }
      case Op.AXS: { // X = (A AND X) - imm, without borrow; flags as CMP
        const ax = this.a & this.x;
        const v = this.r(this.ea(mode, false));
        this.compare(ax, v);
        this.x = (ax - v) & 0xff;
        break;
      }
      // NOP: implied (cycle 2 reads the next byte and throws it away), or the
      // unofficial ones that do their operand read and ignore the value; abs,X
      // takes the fix-up read only on a page cross. src: docs/hardware/nes/cpu-6502.md §6
      case Op.NOP:
        if (mode === Mode.IMP) this.r(this.pc); else this.r(this.ea(mode, false));
        break;
      // implied: cycle 2 reads the next byte and throws it away
      case Op.TAX: this.r(this.pc); this.x = this.zn(this.a); break;
      case Op.TAY: this.r(this.pc); this.y = this.zn(this.a); break;
      case Op.TXA: this.r(this.pc); this.a = this.zn(this.x); break;
      case Op.TYA: this.r(this.pc); this.a = this.zn(this.y); break;
      case Op.TSX: this.r(this.pc); this.x = this.zn(this.s); break;
      case Op.TXS: this.r(this.pc); this.s = this.x; break;
      case Op.INX: this.r(this.pc); this.x = this.zn((this.x + 1) & 0xff); break;
      case Op.INY: this.r(this.pc); this.y = this.zn((this.y + 1) & 0xff); break;
      case Op.DEX: this.r(this.pc); this.x = this.zn((this.x - 1) & 0xff); break;
      case Op.DEY: this.r(this.pc); this.y = this.zn((this.y - 1) & 0xff); break;
      // flag ops change the flag after the poll, so CLI/SEI delay an IRQ by one
      // instruction. src: https://www.nesdev.org/wiki/CPU_interrupts#Delayed_IRQ_response_after_CLI,_SEI,_and_PLP
      case Op.CLC: this.r(this.pc); this.p &= ~C; break;
      case Op.SEC: this.r(this.pc); this.p |= C; break;
      case Op.CLI: this.r(this.pc); this.p &= ~I; break;
      case Op.SEI: this.r(this.pc); this.p |= I; break;
      case Op.CLV: this.r(this.pc); this.p &= ~V; break;
      case Op.CLD: this.r(this.pc); this.p &= ~0x08; break;
      case Op.SED: this.r(this.pc); this.p |= 0x08; break; // D is stored but ignored (2A03)
      // branches. src: docs/hardware/nes/cpu-6502.md §4, https://www.nesdev.org/6502_cpu.txt
      case Op.BPL: this.branch((this.p & N) === 0); break;
      case Op.BMI: this.branch((this.p & N) !== 0); break;
      case Op.BVC: this.branch((this.p & V) === 0); break;
      case Op.BVS: this.branch((this.p & V) !== 0); break;
      case Op.BCC: this.branch((this.p & C) === 0); break;
      case Op.BCS: this.branch((this.p & C) !== 0); break;
      case Op.BNE: this.branch((this.p & Z) === 0); break;
      case Op.BEQ: this.branch((this.p & Z) !== 0); break;
      // stack. src: https://www.nesdev.org/6502_cpu.txt (PHA/PHP, PLA/PLP)
      case Op.PHA: this.r(this.pc); this.push(this.a); break;
      case Op.PHP: this.r(this.pc); this.push(this.p | B | U); break; // src: https://www.nesdev.org/wiki/Status_flags#The_B_flag
      case Op.PLA: this.r(this.pc); this.r(0x100 | this.s); this.a = this.zn(this.pull()); break;
      case Op.PLP: this.r(this.pc); this.r(0x100 | this.s); this.p = (this.pull() & ~B) | U; break;
      // jumps and returns
      case Op.JMP:
        if (mode === Mode.ABS) {
          const lo = this.fetch();
          this.pc = lo | (this.r(this.pc) << 8);
        } else {
          // JMP ($xxFF) takes its high byte from $xx00: the page never carries.
          // src: https://www.nesdev.org/wiki/Instruction_reference#JMP
          const ptr = this.fetch() | (this.fetch() << 8);
          const lo = this.r(ptr);
          this.pc = lo | (this.r((ptr & 0xff00) | ((ptr + 1) & 0xff)) << 8);
        }
        break;
      case Op.JSR: {
        // Pushes the address of its last operand byte. src: https://www.nesdev.org/wiki/Instruction_reference#JSR
        const lo = this.fetch();
        this.r(0x100 | this.s);
        this.push(this.pc >> 8);
        this.push(this.pc & 0xff);
        this.pc = lo | (this.r(this.pc) << 8);
        break;
      }
      case Op.RTS: {
        this.r(this.pc);
        this.r(0x100 | this.s);
        const lo = this.pull();
        this.pc = lo | (this.pull() << 8);
        this.r(this.pc);
        this.pc = (this.pc + 1) & 0xffff;
        break;
      }
      case Op.RTI: {
        // I is restored before the poll, so a pending IRQ fires right after RTI.
        this.r(this.pc);
        this.r(0x100 | this.s);
        this.p = (this.pull() & ~B) | U;
        const lo = this.pull();
        this.pc = lo | (this.pull() << 8);
        break;
      }
      case Op.BRK:
        this.interrupt(true);
        break;
      default:
        throw new Error(`Opcode $${opcode.toString(16).padStart(2, '0')} at $${((this.pc - 1) & 0xffff).toString(16)} is not implemented`);
    }
    return this.cycles - start;
  }

  // ---- addressing ----------------------------------------------------------

  /** Runs the address cycles of `mode` and returns the effective address; the
   * caller does the data access. Indexed reads only take the page-fix cycle when
   * the low byte carries; stores and RMW (`always`) always take it, reading the
   * not-yet-fixed address first. src: https://www.nesdev.org/wiki/CPU_addressing_modes#Indexed_addressing */
  private ea(mode: number, always: boolean): number {
    switch (mode) {
      case Mode.IMM: {
        const addr = this.pc;
        this.pc = (this.pc + 1) & 0xffff;
        return addr;
      }
      case Mode.ZP: return this.fetch();
      case Mode.ZPX: { const d = this.fetch(); this.r(d); return (d + this.x) & 0xff; }
      case Mode.ZPY: { const d = this.fetch(); this.r(d); return (d + this.y) & 0xff; }
      case Mode.ABS: { const lo = this.fetch(); return lo | (this.fetch() << 8); }
      case Mode.ABX: { const lo = this.fetch(); return this.indexed(lo, this.fetch(), this.x, always); }
      case Mode.ABY: { const lo = this.fetch(); return this.indexed(lo, this.fetch(), this.y, always); }
      case Mode.IZX: {
        // The pointer wraps inside page zero. src: docs/hardware/nes/cpu-6502.md §3
        const d = this.fetch();
        this.r(d);
        const ptr = (d + this.x) & 0xff;
        const lo = this.r(ptr);
        return lo | (this.r((ptr + 1) & 0xff) << 8);
      }
      case Mode.IZY: {
        const d = this.fetch();
        const lo = this.r(d);
        return this.indexed(lo, this.r((d + 1) & 0xff), this.y, always);
      }
      default:
        throw new Error(`addressing mode ${mode} has no effective address`);
    }
  }

  private indexed(lo: number, hi: number, index: number, always: boolean): number {
    const sum = lo + index;
    const addr = ((hi << 8) + sum) & 0xffff;
    if (always || sum > 0xff) this.r((hi << 8) | (sum & 0xff)); // dummy read, high byte not fixed yet
    return addr;
  }

  /** SHY abs,X / SHX abs,Y: store reg AND (high byte of the base + 1). When the index carries into the next
   * page the stored value also replaces the target's high byte.
   * src: https://www.nesdev.org/wiki/CPU_unofficial_opcodes (SHX, SHY), blargg instr_test-v5 07-abs_xy */
  private shStore(reg: number, index: number): void {
    const lo = this.fetch();
    this.shWrite(lo, this.fetch(), index, reg);
  }

  private shWrite(lo: number, hi: number, index: number, reg: number): void {
    const sum = lo + index;
    const dummy = (hi << 8) | (sum & 0xff);
    this.r(dummy); // the unfixed-address read every indexed store makes
    const v = reg & ((hi + 1) & 0xff);
    this.w(sum > 0xff ? (v << 8) | (sum & 0xff) : dummy, v);
  }

  private rmw(mode: number, op: number): void {
    const addr = this.ea(mode, true);
    const old = this.r(addr);
    this.w(addr, old);
    let v: number;
    switch (op) {
      case Op.ASL: v = this.asl(old); break;
      case Op.LSR: v = this.lsr(old); break;
      case Op.ROL: v = this.rol(old); break;
      case Op.ROR: v = this.ror(old); break;
      case Op.INC: v = this.zn((old + 1) & 0xff); break;
      case Op.DEC: v = this.zn((old - 1) & 0xff); break;
      case Op.SLO: v = this.asl(old); this.a = this.zn(this.a | v); break;
      case Op.RLA: v = this.rol(old); this.a = this.zn(this.a & v); break;
      case Op.SRE: v = this.lsr(old); this.a = this.zn(this.a ^ v); break;
      case Op.RRA: v = this.ror(old); this.adc(v); break; // ADC uses the carry out of ROR
      case Op.DCP: v = (old - 1) & 0xff; this.compare(this.a, v); break;
      case Op.ISC: v = (old + 1) & 0xff; this.adc(v ^ 0xff); break;
      default: throw new Error(`op ${op} is not a read-modify-write operation`);
    }
    this.w(addr, v);
  }

  /** Taken: +1 cycle (dummy read of the next opcode), +1 more on a page cross
   * (dummy read in the wrong page). A taken branch without a page cross does not
   * poll on its last cycle; with a cross, a poll before cycle 2 or before the
   * page fix both count. src: https://www.nesdev.org/wiki/CPU_interrupts#Branch_instructions_and_interrupts */
  private branch(taken: boolean): void {
    const off = this.fetch();
    if (!taken) return;
    const early = this.prevPoll; // sampled at the end of cycle 1
    this.r(this.pc);
    const target = (this.pc + ((off ^ 0x80) - 0x80)) & 0xffff;
    if ((target ^ this.pc) & 0xff00) {
      this.r((this.pc & 0xff00) | (target & 0xff));
      this.prevPoll ||= early;
    } else {
      this.prevPoll = early;
    }
    this.pc = target;
  }

  /** BRK, IRQ and NMI: 7 cycles. The vector is picked after PCL is pushed, so an
   * NMI arriving earlier hijacks a BRK or IRQ. Pushed B is 1 for BRK only; I is
   * set after the push. src: https://www.nesdev.org/wiki/CPU_interrupts#IRQ_and_NMI_tick-by-tick_execution */
  private interrupt(brk: boolean): void {
    if (brk) this.fetch(); // BRK skips its padding byte
    else { this.r(this.pc); this.r(this.pc); } // forced BRK: opcode and next byte thrown away
    this.push(this.pc >> 8);
    this.push(this.pc & 0xff);
    const vector = this.nmiEdge ? VEC_NMI : VEC_IRQ;
    if (vector === VEC_NMI) this.nmiEdge = false;
    this.push(this.p | U | (brk ? B : 0));
    const lo = this.r(vector);
    this.p |= I;
    this.pc = lo | (this.r(vector + 1) << 8);
    this.prevPoll = false; // the sequence does not poll: one handler instruction always runs
  }

  // ---- ALU -----------------------------------------------------------------
  // src: https://www.nesdev.org/wiki/Status_flags, docs/hardware/nes/cpu-6502.md §2

  private zn(v: number): number {
    this.p = (this.p & ~(Z | N)) | (v === 0 ? Z : 0) | (v & N);
    return v;
  }

  /** Binary ADC; SBC is ADC of the inverted operand. Decimal mode is ignored (2A03). */
  private adc(v: number): void {
    const sum = this.a + v + (this.p & C);
    const overflow = (~(this.a ^ v) & (this.a ^ sum) & 0x80) !== 0;
    this.p = (this.p & ~(C | V)) | (sum > 0xff ? C : 0) | (overflow ? V : 0);
    this.a = this.zn(sum & 0xff);
  }

  private compare(reg: number, v: number): void {
    this.p = (this.p & ~C) | (reg >= v ? C : 0);
    this.zn((reg - v) & 0xff);
  }

  private asl(v: number): number {
    this.p = (this.p & ~C) | (v >> 7);
    return this.zn((v << 1) & 0xff);
  }

  private lsr(v: number): number {
    this.p = (this.p & ~C) | (v & 1);
    return this.zn(v >> 1);
  }

  private rol(v: number): number {
    const carry = this.p & C;
    this.p = (this.p & ~C) | (v >> 7);
    return this.zn(((v << 1) & 0xff) | carry);
  }

  private ror(v: number): number {
    const carry = this.p & C;
    this.p = (this.p & ~C) | (v & 1);
    return this.zn((v >> 1) | (carry << 7));
  }

  // ---- save states -----------------------------------------------------------

  serialize(): Uint8Array {
    const out = new Uint8Array(STATE_SIZE);
    const view = new DataView(out.buffer);
    out[0] = this.a; out[1] = this.x; out[2] = this.y; out[3] = this.s; out[4] = this.p;
    view.setUint16(5, this.pc, true);
    out[7] = (+this.nmiEdge) | (+this.irqLine << 1) | (+this.poll << 2) | (+this.prevPoll << 3);
    view.setFloat64(8, this.cycles, true);
    return out;
  }

  deserialize(d: Uint8Array): void {
    if (d.length !== STATE_SIZE) throw new Error(`CPU state must be ${STATE_SIZE} bytes, got ${d.length}`);
    const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
    this.a = d[0]; this.x = d[1]; this.y = d[2]; this.s = d[3]; this.p = (d[4] & ~B) | U;
    this.pc = view.getUint16(5, true);
    this.nmiEdge = (d[7] & 1) !== 0;
    this.irqLine = (d[7] & 2) !== 0;
    this.poll = (d[7] & 4) !== 0;
    this.prevPoll = (d[7] & 8) !== 0;
    this.cycles = view.getFloat64(8, true);
  }
}
