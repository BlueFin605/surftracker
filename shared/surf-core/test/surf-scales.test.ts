import { describe, expect, it } from 'vitest';
import { BREAKING_SCALE, SIZE_SCALE, WORTH_TRIP_ANSWERS, describeScore, surfScore } from '../src/index';

const NINE = [1, 2, 3, 4, 5, 6, 7, 8, 9];

describe('the size and breaking scales', () => {
  it.each([
    ['size', SIZE_SCALE, ['Too small', 'Perfect size', 'Too big']],
    ['breaking', BREAKING_SCALE, ['Too weak', 'Breaking well', 'Too heavy']],
  ])('%s has three bands of three', (_, scale, labels) => {
    expect(scale.map((band) => band.label)).toEqual(labels);
    expect(scale.flatMap((band) => band.scores.map((s) => s.score))).toEqual(NINE);
  });

  it('says what each score means, and which side of perfect it is on', () => {
    expect(describeScore(SIZE_SCALE, 3)).toEqual({ side: 'under', text: 'Too small' });
    expect(describeScore(SIZE_SCALE, 5)).toEqual({ side: 'good', text: 'Perfect size' });
    expect(NINE.map((n) => describeScore(BREAKING_SCALE, n).text)).toEqual([
      'Hardly breaking',
      'Messy, no power',
      'Soft and crumbly',
      'Good, a little soft',
      'Perfect',
      'Good, a little steep',
      'Closing out',
      'Dumping',
      'Dumping in the shallows',
    ]);
    expect(describeScore(BREAKING_SCALE, 9).side).toBe('over');
  });
});

describe('whether it was worth the trip', () => {
  it('has five answers, from 1 to 5', () => {
    expect(WORTH_TRIP_ANSWERS).toEqual([
      'Not worth getting out of bed',
      'Not worth the travel',
      'Only if I was in the area and bored',
      'If I was already in the area',
      'Absolutely worth the trip',
    ]);
  });
});

describe('surfScore', () => {
  it('falls away from 5 on either side of size', () => {
    expect(NINE.map((size) => surfScore({ size, breaking: 5 }))).toEqual([1, 2, 3, 4, 5, 4, 3, 2, 1]);
  });

  it('puts a messy surf, which can still be surfed, above a dumping one', () => {
    expect(NINE.map((breaking) => surfScore({ size: 5, breaking }))).toEqual([1, 3, 3, 4, 5, 4, 2, 1, 1]);
  });

  it('is the lower of the two', () => {
    expect(surfScore({ size: 8, breaking: 5 })).toBe(2);
    expect(surfScore({ size: 4, breaking: 1 })).toBe(1);
    expect(surfScore({ size: 2, breaking: 2 })).toBe(2);
  });
});
