import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Auth } from './core/auth/auth';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatButtonModule],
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

  protected signOut(): void {
    if (!this.auth.logout()) void this.router.navigate(['/signin']);
  }
}
