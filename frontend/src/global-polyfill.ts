// amazon-cognito-identity-js pulls in `buffer`, which reads Node's `global` while it loads.
// Listed under "polyfills" in angular.json so it runs before anything else.
(globalThis as { global?: typeof globalThis }).global ??= globalThis;
