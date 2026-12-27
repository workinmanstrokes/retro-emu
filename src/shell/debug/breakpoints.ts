// The panel's list of breakpoints. Every change goes straight to the debugger; the panel clears it on close so the
// game never stops with nobody looking.
import type { BreakKind, Debug } from '../../core/core';

export interface Bp { kind: BreakKind; value: number }

export class Breakpoints {
  private list: Bp[] = [];
  private readonly listeners: (() => void)[] = [];

  constructor(private readonly debug: Debug) {}

  all(): readonly Bp[] { return this.list; }
  has(kind: BreakKind, value: number): boolean { return this.list.some((b) => b.kind === kind && b.value === value); }
  subscribe(fn: () => void): void { this.listeners.push(fn); }

  add(bp: Bp): boolean {
    if (this.has(bp.kind, bp.value)) return false;
    this.list.push(bp);
    this.push();
    return true;
  }

  remove(kind: BreakKind, value: number): void {
    this.list = this.list.filter((b) => !(b.kind === kind && b.value === value));
    this.push();
  }

  toggle(kind: BreakKind, value: number): void {
    if (this.has(kind, value)) this.remove(kind, value);
    else this.add({ kind, value });
  }

  clear(): void {
    if (this.list.length === 0) return;
    this.list = [];
    this.push();
  }

  private push(): void {
    this.debug.setBreakpoints(this.list.slice());
    for (const fn of this.listeners) fn();
  }
}
