# Backend: surftracker

What this is: two Lambdas behind one API Gateway HTTP API: the web app's API, whose callers the gateway has already checked, and the MCP server for AI assistants, which checks tokens itself.

Built with: Node.js 24, TypeScript, the AWS SDK for DynamoDB, the MCP server SDK, jose, esbuild, Vitest. Express is used by the local server only.

## Where things are

- `src/handlers/api.ts`: the Lambda entry point. `src/api.ts` assembles the routes and `src/router.ts` matches them and shapes errors.
- `src/handlers/mcp.ts`: the MCP Lambda entry point. `src/mcp/` holds the token check (`auth.ts`), the HTTP handling and sign-in metadata (`http.ts`) and the tools (`server.ts`).
- `src/routes/`: `places.ts`, `ratings.ts`, `forecast.ts` (a location's week, and best), `profile.ts` (the swell a person prefers, and their forecast sites) and `crew.ts` (sharing with others). The comment at the top of each is its endpoint contract.
- `src/conditions/`: `open-meteo.ts` is the client; `lookup.ts` groups places into shared requests and adds the cache and the daily limits.
- `src/db.ts`: data access and the table's key layout. `src/db-memory.ts` is the version tests use.
- `src/crew.ts`: who is in a crew, and so whose records a person may read. The routes get at places and ratings through its `openStore`. `src/crew-places.ts` decides which places are copied on joining and leaving.
- `src/store.ts`: the records of one person, and the places of a person or a crew. The day kept with a rating is a record of its own. `src/older-records.ts` brings places and ratings in an older shape up to date as they are read.
- `src/local.ts`, `src/local-adapter.ts`, `src/fixture-fetch.ts`: the local server, which can answer from saved forecasts. Not part of the Lambda.
- `scripts/`: the bundler, the local table setup, and `move-crew-records.ts`, a one-off that moves crew and membership records to their own keys (its logic is `src/move-crew-records.ts`; delete both once the live records have moved).
- `test/`: Vitest tests. `test/fixtures/` holds saved Open-Meteo replies.
- `tests/api/`: the FullyRested API collection.
