import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { Auth, HOME_URL } from './auth';

/** Signed-out visitors go to the sign-in page, and back to the page they wanted afterwards. */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(Auth);
  const router = inject(Router);
  await auth.whenReady();
  if (auth.isAuthenticated()) return true;
  auth.rememberReturnUrl(state.url);
  return router.createUrlTree(['/signin']);
};

/** For pages open to anyone. Waits until it is known who is signed in, so the page does not change as it opens. */
export const authReady: CanActivateFn = async () => {
  await inject(Auth).whenReady();
  return true;
};

/** The landing page is for visitors: signed-in people go straight to the app. */
export const landingGuard: CanActivateFn = async () => {
  const auth = inject(Auth);
  const router = inject(Router);
  await auth.whenReady();
  auth.takeSignedOutFlag(); // Sign-out ends here, so the next Sign in goes straight to the login page.
  return auth.isAuthenticated() ? router.createUrlTree([HOME_URL]) : true;
};
