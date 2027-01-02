import { Component, computed, effect, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HOME_URL } from '../../core/auth/auth';
import { AccountRow } from '../../core/nav/account-row';
import { EXTRA_PLACES, MORE_LINKS, availableItems } from '../../core/nav/nav-items';
import { wideScreen } from '../../core/nav/wide';
import { Setup } from '../../core/setup/setup';

/** The phone's last tab. A wide screen has all of this in the sidebar, so it moves on from here. */
@Component({
  selector: 'app-more',
  imports: [RouterLink, AccountRow],
  template: `
    @if (!wide()) {
      <h1>More</h1>
      <ul class="plain-list">
        @for (item of items(); track item.link) {
          <li><a [routerLink]="item.link" [attr.data-testid]="item.testId">{{ item.label }}</a></li>
        }
      </ul>
      <app-account-row />
    }
  `,
  styles: `
    ul {
      margin-bottom: 24px;
    }
    a {
      display: flex;
      align-items: center;
      min-height: 56px;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      color: var(--mat-sys-on-surface);
      text-decoration: none;
    }
  `,
})
export class MorePage {
  private readonly setup = inject(Setup);
  protected readonly wide = wideScreen();
  protected readonly items = computed(() => availableItems([...EXTRA_PLACES, ...MORE_LINKS], this.setup.pending()));

  constructor() {
    const router = inject(Router);
    effect(() => {
      if (this.wide()) void router.navigateByUrl(HOME_URL, { replaceUrl: true });
    });
  }
}
