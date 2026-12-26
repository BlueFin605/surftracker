# e2e: surftracker

What this is: the local stack, and browser tests of the main flows, on a phone (375 px wide) and a desktop browser.

Built with: Playwright, and LocalStack in Docker for DynamoDB.

## Where things are

- `scripts/stack.mjs`: starts and stops the stack. `scripts/ports.mjs` holds its ports and names, and `scripts/static-server.mjs` serves the built app.
- `playwright.config.ts`: browser size, time zone and address.
- `tests/surf-log.spec.ts`: the flows. `tests/updates.spec.ts`: installing, and moving to a new version. `tests/support.ts` clears the test user's data and checks for sideways scrolling.
