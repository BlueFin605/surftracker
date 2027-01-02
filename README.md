# surftracker

A surf log for your phone, kept to yourself or shared with friends. Pin the beaches and spots you surf, rate the size of each surf and how it was breaking, say whether it was worth the trip, and let the app fill in the swell, wind and tide. It then tells you what a beach is doing now or later this week, and which of your places should be best on a given day.

- **Places:** a location (a beach) holds one or more spots, each pinned on a map. A new one starts with a spot of the same name, at the same pin. Conditions are looked up at the location's pin and shared by its spots. To find a spot or get directions, open it in Google Maps from Best, from its past ratings in Check, or from any map in the app.
- **Log:** two scores per surf, both from 1 to 9 with 5 as perfect: whether the size was right for you (too small to too big), and how it was breaking (too weak to too heavy). You also say whether it was worth the trip, from 1 (not worth getting out of bed) to 5 (absolutely worth it), and only that answer scores the surf. Surfs logged before the question was asked count towards no score until answered; the log lists them. You also get the conditions looked up for that beach and time. Correct any value; the looked-up one is kept beside it. Every hour of that day is kept too, for good, so you can open an old surf and see how the day looked with your surf marked on it.
- **Check:** a week of swell, wind and tide at a location in daylight, with a score for each spot. Open a day to see every hour, tide times, and your past ratings from similar conditions first.
- **Best:** your places ranked for a date by their best spot. For today it looks only at the hours still to come. Open a place to see its spots, scored from your own ratings where the conditions are similar, otherwise from the forecast.
- **Crew:** share logs with friends. Everyone in a crew has the same list of places and sees everyone's ratings and notes, each with a name. Tap a name to hide that person's. Scores still use only your own ratings, as what size is right differs between people.
- **Links:** add links to your favourite surf forecasting sites on each place, and to any surfcams there. They show on the Best page, and when you check the place or log a surf.
- **Settings:** the swell height you like best. Pick a level (learner, intermediate, advanced or expert) to fill it in, or set your own range. Also the forecasting sites you use: each can be linked to your places, and gets a box for what it said when you log a surf.

The first time you sign in, the app guides you through your level and your first place. You can skip either.

You can install it from the browser's menu like any other app. When a new version is out, it asks before updating. Settings, the FAQ and signing out are at the bottom of the sidebar, or under the More tab on a phone, along with which version you have. Settings also has your email address, the way to connect an AI assistant and a button that checks for updates.

Common questions are answered at `/faq`, which is in the same place and open to anyone.

## Sharing

Everything is private to the person who logged it, unless they join a crew. You can be in one crew at a time.

- **Start or join:** open Crew (in the sidebar, or under More on a phone) to start one, and make an invite link. It works for 7 days, for anyone who has it. The person who opens it picks a name and chooses whether to share or just use the app. Email addresses are never shown.
- **What is shared:** all your places, ratings and notes, with everyone in the crew, including people who are invited later. Anyone in the crew can add or change a place. Only you can change or delete your ratings.
- **The same beach twice:** when you join, you say which of your places the crew already has. Your ratings move to those, and the rest are added.
- **Leave:** at any time. Your ratings disappear from the crew. You keep them, with your own copy of the places you brought, added or rated. The person who has been in the crew longest can remove someone, which also stops every invite link made so far.

## How the forecast scores work

A score from 1 to 5 multiplies three things, so one bad part spoils the rest:

- **Size:** best inside the range in your settings, falling away on either side. A long-period swell counts as bigger, and a swell that has to wrap around to reach the beach counts as smaller.
- **Period:** longer is better, up to about 12 seconds.
- **Wind:** light or off the land is best. Strong wind off the sea is worst.

You are asked which way the beach faces when you add a location, and can change it on each spot. Without it, the wind is treated as blowing across it and the swell as arriving in full. The weights are our own judgement, not those of any forecasting site. A score is about how good the surf is, not whether it is safe.

## Where the conditions come from

[Open-Meteo](https://open-meteo.com) provides the swell, wind and sea level, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It needs no key. Things to know:

- **The free service is for non-commercial use**, up to 10,000 requests a day. surftracker stops at 8,000 a day for the whole app and 500 a day for each person, then shows conditions as not available until the next day (UTC). A new location costs two requests, for one day or a whole week; repeats are served from a cache.
- **Swell period is the peak period**, the one surf forecasts usually quote. It comes from the ECMWF model and is for the whole sea, so on a day with little swell it can be the period of the wind waves. Before November 2025 there is only the average period, which is a few seconds shorter. Swell height and direction come from Open-Meteo's best match.
- Swell is forecast about 8 to 11 days ahead. Further out, there is no ranking.
- The tide comes from modelled sea level on a coarse grid, and may be missing for older dates. **Do not use it for navigation.**
- Location coordinates are sent rounded to two decimals (about 1 km), with nothing about who is asking.

Map tiles come from [OpenStreetMap](https://www.openstreetmap.org/copyright). Forecasting sites and surfcams are links only: the app never reads their pages. Google Maps is a link too: it gets a position only when you tap it.

## Run it

You need Node.js 24 or later and Docker.

```
npm install
npm run stack:up
```

Open http://127.0.0.1:4220. You are signed in as a local test user, and conditions come from saved replies, so no internet or AWS account is needed. `npm run stack:down` stops it.

To work on the frontend with live reload, run only the API in the stack and serve the app at the address that API accepts:

```
npm run stack:api -w e2e
npm start -w frontend -- --host 127.0.0.1 --port 4220
```

If a port is taken, set `SURFTRACKER_LOCALSTACK_PORT` (4587), `SURFTRACKER_BACKEND_PORT` (3020) or `SURFTRACKER_FRONTEND_PORT` (4220). A frontend served with `npm start` always calls port 3020.

## Test it

| What | Command |
|---|---|
| Types and lint | `npm run typecheck` and `npm run lint` |
| Unit tests | `npm test` |
| Infrastructure (.NET 10) | `npm run build -w backend`, then `dotnet test infrastructure/test/Infrastructure.Tests` |
| Browser, at phone and desktop width | `npx playwright install chromium` once, `npm run stack:up`, then `npm run e2e -w e2e` |
| API | `npm run stack:api -w e2e`, then run the FullyRested collection in `backend/tests/api` on its `local` environment |

No test calls Open-Meteo or AWS.

## Deploy it

You need the .NET 10 SDK, the AWS CDK CLI, AWS credentials, a Route 53 hosted zone for the parent of your domain, and a certificate for the domain in `us-east-1` (CloudFront accepts no other region).

1. Copy `config.example.json` to `config.json`, which git ignores, and fill it in:

   | Key | Meaning |
   |---|---|
   | `prefix`, `environment` | Start and end of every resource name |
   | `region` | AWS region |
   | `domain` | Website address. The API is served at `api.` plus this. |
   | `hostedZoneId` | Optional. Leave it out to look the zone up by name. |
   | `identity` | Optional. An existing Cognito user pool, with Google sign-in set up, and its login domain. Leave it out to create a pool with email sign-in. |

2. Build the API, then deploy from `infrastructure/`:

   ```
   npm run build -w backend
   cd infrastructure
   cdk deploy -c globalCertArn=<certificate ARN>
   ```

   With `identity` set, the stack also serves an MCP server at `https://api.<domain>/mcp` for AI assistants. Sign-in works once the pool has a resource server with that address as its identifier, and lets the assistant in. It has tools to read places, logged surfs, a place's forecast and the best spots for a day, and to log and correct surfs and add and change places. None of them deletes anything. They do nothing until the person turns access on, in Settings, then AI assistants, where they choose between read only and read and change.

   `-c configFile=<path>` reads the settings from somewhere else. `-c identityUserPoolId=... -c identityDomain=...` override `identity`.

3. Build the website with the stack's outputs in these variables, then copy `frontend/dist/browser` to the `SpaBucketName` bucket and invalidate the `DistributionId` distribution:

   | Variable | Value |
   |---|---|
   | `NG_APP_VERSION` | the version shown in the app, such as `12 (20779a4)` |
   | `NG_APP_API_BASE_URL` | output `ApiUrl` |
   | `NG_APP_COGNITO_REGION` | your region |
   | `NG_APP_COGNITO_USER_POOL_ID` | output `UserPoolId` |
   | `NG_APP_COGNITO_CLIENT_ID` | output `UserPoolClientId` |
   | `NG_APP_COGNITO_DOMAIN` | output `AuthDomain` |
   | `NG_APP_COGNITO_REDIRECT_URI` | `https://<domain>/callback` |

   ```
   npm run build -w frontend
   ```

   Built with none of them set, the site is a placeholder that cannot be used.

Two CloudWatch alarms show API failures, and the `ConditionsLookupFailed` metric counts failed requests to Open-Meteo. The alarms notify nobody until you add an action to them.

For how the repository is laid out, see [SYSDOC.md](SYSDOC.md).
