import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Auth } from '../../core/auth/auth';

/** Where the login page returns to: finishes signing in, then goes on to the page the person wanted. */
@Component({
  selector: 'app-callback',
  imports: [MatButtonModule, RouterLink],
  template: `
    @if (error(); as message) {
      <h1>Sign-in failed</h1>
      <p role="alert" class="error">{{ message }}</p>
      <a mat-flat-button routerLink="/signin" replaceUrl data-testid="sign-in-again">Try again</a>
    } @else {
      <p role="status">Signing you in...</p>
    }
  `,
})
export class Callback {
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.finish();
  }

  private async finish(): Promise<void> {
    const code = this.query.get('code');
    const state = this.query.get('state');
    if (!code || !state) {
      this.error.set('Sign-in was not completed.');
      return;
    }
    try {
      await this.auth.completeSignIn(code, state);
      await this.router.navigateByUrl(this.auth.takeReturnUrl(), { replaceUrl: true });
    } catch (err: unknown) {
      this.error.set(err instanceof Error ? err.message : 'Sign-in could not be completed. Please try again.');
    }
  }
}
