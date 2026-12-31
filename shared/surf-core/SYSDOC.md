# surf-core: surftracker

What this is: the rules both the API and the web app use (`@surftracker/surf-core`). Pure functions with no input or output, consumed as TypeScript source, so there is no build.

## Where things are

- `src/types.ts`: locations with their links, spots, ratings, preferences, conditions, and the API's forecast and best replies.
- `src/rules.ts`: checks on input, with the limits and field names.
- `src/conditions.ts`: applying corrections, compass points, and tide stage and high and low tides from hourly sea level.
- `src/forecast-score.ts`: the levels and their preferred swell, and the score a forecast gets for a person.
- `src/surf-scales.ts`: the size and breaking scales and the worth-the-trip answers a surf is rated on, and the score out of 5 that size and breaking give, which is kept for analysis and neither shown nor ranked.
- `src/crew.ts`: what the API says about crews, and which places are probably the same.
- `src/ranking.ts`: when two sets of conditions are similar, scoring past surfs by whether they were worth the trip, choosing between ratings and the forecast score, and ranking.
- `test/`: Vitest tests, one file per module.
