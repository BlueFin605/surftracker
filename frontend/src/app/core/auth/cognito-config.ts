import { InjectionToken } from '@angular/core';
import { CognitoUserPool } from 'amazon-cognito-identity-js';
import { environment } from '../../../environments/environment';

/** Injectable, so tests can pass a double. */
export const USER_POOL = new InjectionToken<CognitoUserPool>('USER_POOL', {
  providedIn: 'root',
  factory: () => new CognitoUserPool({ UserPoolId: environment.cognito.userPoolId, ClientId: environment.cognito.clientId }),
});
