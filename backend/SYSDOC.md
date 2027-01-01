# Backend: surftracker

What this is: two Lambdas behind one API Gateway HTTP API: the web app's API, whose callers the gateway has already checked, and the MCP server for AI assistants, which checks tokens itself.

Built with: Node.js 24, TypeScript, the AWS SDK for DynamoDB, the MCP server SDK, jose, esbuild, Vitest. Express is used by the local server only.

## Where things are

- `src/handlers/api.ts`: the Lambda entry point. `src/api.ts` assembles the routes and `src/router.ts` matches them and shapes errors.
- `src/handlers/mcp.ts`: the MCP Lambda entry point. `src/mcp/` holds the token check (`auth.ts`), the HTTP handling and sign-in metadata (`http.ts`) and the server (`server.ts`) with its tools. `tools.ts` is the list of tools and the checks made before one runs; `read-tools.ts` holds `list_places`, `list_ratings`, `find_best_spots` and `get_forecast`, `write-tools.ts` holds `log_surf`, `change_rating`, `add_location`, `add_spot`, `change_location` and `change_spot`, and `replies.ts` shapes what they answer. `whoami` gives the sign-in email, which the web API keeps in the person's own `AISET#` partition (`ACCOUNT`) (`account.ts`) whenever the AI assistants page is read or saved; until then it answers with an error. Before a tool runs it checks the person's setting (off, read or change) and counts the call (1,000 a day, UTC; new places also have a limit of 10 a day). `user-scope.ts` reaches the table: it assumes a data role tagged with the person, then their crew, then the other members, and is the only file there that builds a database client. The function needs `TABLE_NAME`, `READ_ROLE_ARN` and `DATA_ROLE_ARN`, and does not start without them.
- `src/routes/`: `places.ts`, `ratings.ts`, `forecast.ts` (a location's week, and best), `profile.ts` (the swell a person prefers, and their forecast sites) `crew.ts` (sharing with others) and `assistant-access.ts` (what an AI assistant may do; the value is read and written by `src/assistant-access.ts`). The comment at the top of each is its endpoint contract.
- `src/conditions/`: `open-meteo.ts` is the client; `lookup.ts` groups places into shared requests and adds the cache and the daily limits.
- `src/db.ts`: data access and the table's key layout. `src/db-memory.ts` is the version tests use.
- `src/crew.ts`: who is in a crew, and so whose records a person may read. The routes get at places and ratings through its `openStore`, and the MCP server through `openReadStore`, which writes nothing: it does not finish anyone's join, and names the crewmates it leaves out. Its tools that save use `openChangeStore`, which adds saving to that, but no deleting. `src/crew-places.ts` decides which places are copied on joining and leaving.
- `src/changes.ts`: saving a surf, a place or a spot, used by the routes and the tools, so both apply the same rules.
- `src/views.ts`: what a person is shown (places, the surf log, a location's week, best), put together from either store, so the web app and the tools agree. `test/mcp/imports.test.ts` keeps `src/mcp/` off the database.
- `src/store.ts`: the records of one person, and the places of a person or a crew. The day kept with a rating is a record of its own. `src/older-records.ts` brings places and ratings in an older shape up to date as they are read.
- `src/local.ts`, `src/local-adapter.ts`, `src/local-mcp.ts`, `src/fixture-fetch.ts`: the local server for the API and the MCP server, which does not check tokens and can answer from saved forecasts. Not part of the Lambdas.
- `scripts/`: the bundler, the local table setup, and `move-crew-records.ts`, a one-off that moves crew and membership records to their own keys (its logic is `src/move-crew-records.ts`; delete both once the live records have moved).
- `test/`: Vitest tests. `test/fixtures/` holds saved Open-Meteo replies.
- `tests/api/`: the FullyRested API collection.
