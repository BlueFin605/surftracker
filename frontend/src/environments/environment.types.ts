export interface Environment {
  production: boolean;
  /** The deployed version, such as "12 (20779a4)": the deploy's number and the commit. */
  version: string;
  /** The date it was built: 2026-12-26. */
  builtOn: string;
  /** Whether the build has a service worker, which `ng serve` does not. */
  serviceWorker: boolean;
  /** API origin with no trailing slash, e.g. https://api.surftracker.example.com. */
  apiBaseUrl: string;
  cognito: {
    region: string;
    userPoolId: string;
    clientId: string;
    /** Hosted UI domain without scheme, e.g. auth.example.com. */
    domain: string;
    redirectUri: string;
  };
  /** Local development only: skip Cognito and use an unsigned token. Always false in production builds. */
  disableAuth: boolean;
}
