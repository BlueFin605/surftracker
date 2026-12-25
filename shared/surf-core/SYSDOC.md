# surf-core: surftracker

What this is: the rules both the API and the web app use (`@surftracker/surf-core`). Pure functions with no input or output, consumed as TypeScript source, so there is no build.

## Where things are

- `src/types.ts`: locations, spots, ratings, conditions, and the API's forecast and best replies.
- `src/rules.ts`: checks on input, with the limits and field names.
- `src/conditions.ts`: applying corrections, compass points, and tide stage and high and low tides from hourly sea level.
- `src/ranking.ts`: when two sets of conditions are similar, scores from ratings or from the forecast, and ranking.
- `test/`: Vitest tests, one file per module.
