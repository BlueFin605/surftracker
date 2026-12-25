export interface Environment {
  production: boolean;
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
