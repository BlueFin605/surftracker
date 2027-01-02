# e2e: surftracker

What this is: the local stack, and browser tests of the main flows, on a phone (375 px wide) and a desktop browser.

Built with: Playwright, and LocalStack in Docker for DynamoDB.

## Where things are

- `scripts/stack.mjs`: starts and stops the stack. `scripts/ports.mjs` holds its ports and names, and `scripts/static-server.mjs` serves the built app.
- `playwright.config.ts`: browser size, time zone and address.
- `screenshots/capture.mjs`: takes the landing page's pictures, and the one shown when a link is shared, with made-up places. Run `npm run screenshots -w e2e` with the stack up when the app looks different.
- `tests/public-pages.spec.ts`: the landing page and the FAQ. `tests/surf-log.spec.ts`: the flows for one person. `tests/setup.spec.ts`: the setup for a new person. `tests/crew.spec.ts`: sharing with someone else. `tests/assistants.spec.ts`: the AI assistants page. `tests/navigation.spec.ts`: the tabs and More on a phone, the sidebar on a wide screen, Settings and the old addresses. `tests/updates.spec.ts`: installing, and moving to a new version. `tests/support.ts` clears the test users' data and checks for sideways scrolling, and opens the More items at either width.
