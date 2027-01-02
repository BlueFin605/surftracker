import { BreakpointObserver } from '@angular/cdk/layout';
import { inject, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

/** From this width the sidebar replaces the bottom tabs. */
export const WIDE = '(min-width: 768px)';

/** Whether the screen is wide. Only one of the sidebar and the tabs is ever in the page, so nothing is there twice. */
export function wideScreen(): Signal<boolean> {
  return toSignal(
    inject(BreakpointObserver)
      .observe(WIDE)
      .pipe(map((state) => state.matches)),
    { requireSync: true },
  );
}
