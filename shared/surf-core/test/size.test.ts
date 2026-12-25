import { expect, it } from 'vitest';
import { SIZE_BANDS, sizeBand } from '../src/index';

it('puts every size score in a band of three', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((fit) => sizeBand(fit).label)).toEqual([
    ...['Too small', 'Too small', 'Too small'],
    ...['Perfect size', 'Perfect size', 'Perfect size'],
    ...['Too big', 'Too big', 'Too big'],
  ]);
  expect(SIZE_BANDS.flatMap((band) => band.scores)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
});
