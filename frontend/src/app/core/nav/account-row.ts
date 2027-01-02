import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { Auth } from '../auth/auth';

/** Sign out, who is signed in and the version running: the end of the More items. */
@Component({
  selector: 'app-account-row',
  imports: [MatButtonModule],
  template: `
    <button mat-stroked-button type="button" data-testid="sign-out" (click)="signOut()">Sign out</button>
    <div class="who">
      <p data-testid="menu-email">{{ auth.user()?.email }}</p>
      <p data-testid="menu-version">Version {{ version }}</p>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
    }
    /* In the sidebar: one row, with the button on the right. */
    :host(.beside) {
      flex-direction: row-reverse;
      align-items: center;
    }
    button {
      flex: none;
      min-height: 48px;
    }
    :host(.beside) button {
      min-width: 0;
      padding: 0 12px;
    }
    .who {
      min-width: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
      overflow-wrap: anywhere;
    }
    :host(.beside) .who {
      flex: 1;
      font-size: 0.75rem;
    }
    p {
      margin: 0;
    }
  `,
})
export class AccountRow {
  protected readonly auth = inject(Auth);
  private readonly router = inject(Router);
  protected readonly version = environment.version;

  protected signOut(): void {
    if (!this.auth.logout()) void this.router.navigate(['/signin']);
  }
}
