import { Component, computed, inject, output } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { RouterLink } from '@angular/router';
import { environment } from '../../environments/environment';
import { Auth } from './auth/auth';

/** The round button at the top right: who is signed in, their preferences and crew, AI assistants, the FAQ, signing out, and the version running. */
@Component({
  selector: 'app-account-menu',
  imports: [MatMenuModule, RouterLink],
  template: `
    <button type="button" class="avatar" aria-label="Account menu" [matMenuTriggerFor]="menu" data-testid="account-menu">
      <span aria-hidden="true">{{ initial() }}</span>
    </button>
    <mat-menu #menu="matMenu" xPosition="before">
      <p class="line" data-testid="menu-email">{{ auth.user()?.email }}</p>
      <a mat-menu-item routerLink="/profile" data-testid="nav-profile">Preferences</a>
      <a mat-menu-item routerLink="/crew" data-testid="nav-crew">Crew</a>
      <a mat-menu-item routerLink="/assistants" data-testid="nav-assistants">AI assistants</a>
      <a mat-menu-item routerLink="/faq" data-testid="nav-faq">FAQ</a>
      <button mat-menu-item type="button" data-testid="sign-out" (click)="signOut.emit()">Sign out</button>
      <p class="line" data-testid="menu-version">Version {{ version }}</p>
    </mat-menu>
  `,
  styles: `
    .avatar {
      display: grid;
      place-items: center;
      width: 48px;
      height: 48px;
      padding: 0;
      border: 4px solid transparent; /* Shows as 40 px, but takes a tap over 48. */
      border-radius: 50%;
      background: var(--mat-sys-primary) padding-box;
      color: var(--mat-sys-on-primary);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .avatar:focus-visible {
      outline: 3px solid var(--mat-sys-on-surface);
      outline-offset: -3px;
    }
    .line {
      margin: 0;
      padding: 8px 12px;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
      overflow-wrap: anywhere;
    }
  `,
})
export class AccountMenu {
  protected readonly auth = inject(Auth);
  readonly signOut = output();
  protected readonly version = environment.version;
  protected readonly initial = computed(() => this.auth.user()?.email.charAt(0).toUpperCase() || '?');
}
