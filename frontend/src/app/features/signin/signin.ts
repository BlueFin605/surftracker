import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import { Auth } from '../../core/auth/auth';

/** Sends signed-out people to the login page. Waits for a tap when they have just signed out. */
@Component({
  selector: 'app-signin',
  imports: [MatButtonModule],
  template: `
    <h1>Sign in</h1>
    @if (failed()) {
      <p role="alert" class="error">The login page could not be opened. Please try again.</p>
    }
    @if (waiting()) {
      <button mat-flat-button type="button" data-testid="sign-in" (click)="start()">Sign in</button>
    } @else {
      <p role="status">Taking you to the login page...</p>
    }
  `,
})
export class Signin {
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);
  protected readonly waiting = signal(this.auth.takeSignedOutFlag());
  protected readonly failed = signal(false);

  constructor() {
    if (!this.waiting()) void this.start();
  }

  protected async start(): Promise<void> {
    this.waiting.set(false);
    this.failed.set(false);
    try {
      await this.auth.whenReady();
      if (!this.auth.isAuthenticated()) await this.auth.startSignIn();
      if (this.auth.isAuthenticated()) await this.router.navigateByUrl(this.auth.takeReturnUrl(), { replaceUrl: true });
    } catch (err: unknown) {
      console.error(err);
      this.failed.set(true);
      this.waiting.set(true);
    }
  }
}
