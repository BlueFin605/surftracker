import type { Environment } from './environment.types';

export const environment: Environment = {
  production: false,
  version: 'dev',
  builtOn: 'just now',
  serviceWorker: false,
  apiBaseUrl: 'http://localhost:3020',
  cognito: {
    region: 'us-east-1',
    userPoolId: 'us-east-1_testPoolId0',
    clientId: 'testclientid1234567890ab',
    domain: 'auth.example.com',
    redirectUri: 'http://localhost:5183/callback',
  },
  disableAuth: true, // Local default. Set to false to try a real login.
};
