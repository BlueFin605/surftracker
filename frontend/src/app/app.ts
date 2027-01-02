import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { Auth } from './core/auth/auth';
import { AccountRow } from './core/nav/account-row';
import { EXTRA_PLACES, MORE_LINKS, PLACES, availableItems } from './core/nav/nav-items';
import { wideScreen } from './core/nav/wide';
import { Setup, WELCOME_URL } from './core/setup/setup';
import { AppUpdates } from './core/updates/app-updates';
import { UpdateBar } from './core/updates/update-bar';

/** The More tab is also marked on the pages it leads to. */
const UNDER_MORE = /^\/(more|crew|settings|faq)(\/|$)/;

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AccountRow, UpdateBar],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '[class.with-sidebar]': 'auth.isAuthenticated() && wide()' },
})
export class App {
  protected readonly auth = inject(Auth);
  private readonly router = inject(Router);
  private readonly setup = inject(Setup);
  protected readonly wide = wideScreen();

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
  );
  private readonly path = computed(() => this.url()?.split(/[?#]/)[0] ?? '');
  /** Most places would only lead back to the setup. */
  private readonly isSettingUp = computed(() => this.path() === WELCOME_URL || this.setup.pending());

  protected readonly isLanding = computed(() => this.path() === '/');

  protected readonly tabs = computed(() => availableItems(PLACES, this.isSettingUp()));
  protected readonly sidebarPlaces = computed(() => availableItems([...PLACES, ...EXTRA_PLACES], this.isSettingUp()));
  protected readonly sidebarMore = computed(() => availableItems(MORE_LINKS, this.isSettingUp()));

  protected readonly underMore = computed(() => UNDER_MORE.test(this.path()));
  protected readonly moreCurrent = computed(() => {
    if (!this.underMore()) return null;
    return this.path() === '/more' ? 'page' : 'true';
  });

  constructor() {
    inject(AppUpdates).start();
  }
}
