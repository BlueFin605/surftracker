import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AccountMenu } from './core/account-menu';
import { Auth } from './core/auth/auth';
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
