import { Injectable, inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { ApiClient } from '../api/api-client';
import { Auth, HOME_URL } from '../auth/auth';

export const WELCOME_URL = '/welcome';
const STORAGE_KEY = 'surftracker.setUp';

/** Whether a person has been through the setup, which is when they have saved their preferences. */
@Injectable({ providedIn: 'root' })
export class Setup {
  private readonly api = inject(ApiClient);
  private readonly auth = inject(Auth);

  /** Asks the server until the answer is no, which is then remembered on this device. A failure counts as no: the app must still open. */
  async isNeeded(): Promise<boolean> {
    await this.auth.whenReady(); // Guards run side by side, so this can come before the sign-in check is done.
    if (!this.auth.isAuthenticated()) return false;
    try {
      if (localStorage.getItem(STORAGE_KEY) === this.userId()) return false;
      if ((await this.api.profile()).isSaved === false) return true;
      this.finish();
    } catch (err: unknown) {
      console.warn('Could not check whether the person has set up', err);
    }
    return false;
  }

  /** Call once the preferences are saved. */
  finish(): void {
    try {
      localStorage.setItem(STORAGE_KEY, this.userId());
    } catch (err: unknown) {
      console.warn('Could not remember that the person has set up', err); // The server is asked again next time.
    }
  }

  private userId(): string {
    return this.auth.user()?.userId ?? '';
  }
}

/** Sends new people to the setup first. */
export const setupGuard: CanActivateFn = async () => {
  const router = inject(Router);
  return (await inject(Setup).isNeeded()) ? router.createUrlTree([WELCOME_URL]) : true;
};

/** The setup is only for new people, so it never overwrites what someone has chosen. */
export const welcomeGuard: CanActivateFn = async () => {
  const router = inject(Router);
  return (await inject(Setup).isNeeded()) ? true : router.createUrlTree([HOME_URL]);
};
