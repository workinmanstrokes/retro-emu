// What the debug panel's views share.
import type { Debug } from '../../core/core';
import type { Notice } from '../session';
import type { Breakpoints } from './breakpoints';

/** One tab's content. `refresh` redraws it from the debugger; the panel calls it only while the tab is showing. */
export interface View { readonly el: HTMLElement; refresh(): void }

export interface Ctx {
  readonly debug: Debug;
  readonly bps: Breakpoints;
  notify(n: Notice): void;
  /** Why the game last stopped ("Stopped at exec $C5F5"), or ''. */
  note(): string;
}
