# Backend: surftracker

What this is: the HTTP API, as one Lambda behind an API Gateway HTTP API that has already checked the caller's token.

Built with: Node.js 24, TypeScript, the AWS SDK for DynamoDB, esbuild, Vitest. Express is used by the local server only.

## Where things are

- `src/handlers/api.ts`: the Lambda entry point. `src/api.ts` assembles the routes and `src/router.ts` matches them and shapes errors.
- `src/routes/`: `places.ts`, `ratings.ts`, `forecast.ts` (a location's week, and best) and `profile.ts` (the swell a person prefers). The comment at the top of each is its endpoint contract.
- `src/conditions/`: `open-meteo.ts` is the client; `lookup.ts` groups places into shared requests and adds the cache and the daily limits.
- `src/db.ts`: data access and the table's key layout. `src/db-memory.ts` is the version tests use.
- `src/store.ts`: one person's records. The day kept with a rating is a record of its own.
- `src/local.ts`, `src/local-adapter.ts`, `src/fixture-fetch.ts`: the local server, which can answer from saved forecasts. Not part of the Lambda.
- `scripts/`: the bundler and the local table setup.
- `test/`: Vitest tests. `test/fixtures/` holds saved Open-Meteo replies.
- `tests/api/`: the FullyRested API collection.
