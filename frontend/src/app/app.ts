import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AccountMenu } from './core/account-menu';
import { Auth } from './core/auth/auth';
import { WELCOME_URL } from './core/setup/setup';
import { AppUpdates } from './core/updates/app-updates';
import { UpdateBar } from './core/updates/update-bar';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AccountMenu, UpdateBar],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly auth = inject(Auth);
  private readonly router = inject(Router);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
  );
  /** The tabs would only lead back to the setup. */
  protected readonly isSettingUp = computed(() => this.url() === WELCOME_URL);

  protected readonly isLanding = computed(() => this.url()?.split(/[?#]/)[0] === '/');

  protected readonly tabs = [
    { link: '/best', label: 'Best' },
    { link: '/check', label: 'Check' },
    { link: '/log', label: 'Log' },
    { link: '/places', label: 'Places' },
  ];

  constructor() {
    inject(AppUpdates).start();
  }

  protected signOut(): void {
    if (!this.auth.logout()) void this.router.navigate(['/signin']);
  }
}
