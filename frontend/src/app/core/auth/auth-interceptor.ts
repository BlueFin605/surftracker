import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Auth } from './auth';

/** True when `url` is on the API's own origin. Compares parsed origins, so a lookalike host never gets the token. */
export function isApiUrl(url: string): boolean {
  try {
    return new URL(url, document.baseURI).origin === new URL(environment.apiBaseUrl).origin;
  } catch {
    return false; // Not an address at all, so not the API.
  }
}

const isUnauthorized = (err: unknown): boolean => err instanceof HttpErrorResponse && err.status === 401;

/** Adds the login token to API calls. After a 401 it refreshes the token and tries once more, then signs out. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiUrl(req.url)) return next(req);
  const auth = inject(Auth);
  const router = inject(Router);

  const send = (token: string | null) => next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
  const signOutAndFail = (err: unknown) => {
    if (isUnauthorized(err)) {
      const returnUrl = router.url;
      auth.signOut();
      auth.rememberReturnUrl(returnUrl);
      void router.navigate(['/signin']);
    }
    return throwError(() => err);
  };

  return send(auth.idToken()).pipe(
    catchError((err: unknown) => {
      if (!isUnauthorized(err)) return throwError(() => err);
      return from(auth.refreshIdToken()).pipe(
        switchMap((token) => (token ? send(token) : throwError(() => err))),
        catchError(signOutAndFail),
      );
    }),
  );
};
