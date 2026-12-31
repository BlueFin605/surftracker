import type { RatingInput } from './types';

/** Which side of perfect a score is on. */
export type Side = 'under' | 'good' | 'over';

/** Three scores next to each other. `text` is there when a score means more than its band says. */
export interface Band {
  side: Side;
  label: string;
  scores: readonly { score: number; text?: string }[];
}

/** Both scales run from 1 to 9 with perfect in the middle. */
export const PERFECT = 5;
export const MAX_SCALE = 9;

export const SIZE_SCALE: readonly Band[] = [
  { side: 'under', label: 'Too small', scores: [{ score: 1 }, { score: 2 }, { score: 3 }] },
  { side: 'good', label: 'Perfect size', scores: [{ score: 4 }, { score: 5 }, { score: 6 }] },
  { side: 'over', label: 'Too big', scores: [{ score: 7 }, { score: 8 }, { score: 9 }] },
];

export const BREAKING_SCALE: readonly Band[] = [
  {
    side: 'under',
    label: 'Too weak',
    scores: [
      { score: 1, text: 'Hardly breaking' },
      { score: 2, text: 'Messy, no power' },
      { score: 3, text: 'Soft and crumbly' },
    ],
  },
  {
    side: 'good',
    label: 'Breaking well',
    scores: [
      { score: 4, text: 'Good, a little soft' },
      { score: 5, text: 'Perfect' },
      { score: 6, text: 'Good, a little steep' },
    ],
  },
  {
    side: 'over',
    label: 'Too heavy',
    scores: [
      { score: 7, text: 'Closing out' },
      { score: 8, text: 'Dumping' },
      { score: 9, text: 'Dumping in the shallows' },
    ],
  },
];

/** What one score on a scale means. */
export function describeScore(scale: readonly Band[], score: number): { side: Side; text: string } {
  const band = scale.find((b) => b.scores.some((s) => s.score === score))!;
  return { side: band.side, text: band.scores.find((s) => s.score === score)?.text ?? band.label };
}

/** The answers to whether a surf was worth the trip, for 1 to {@link MAX_SCORE} in order. */
export const WORTH_TRIP_ANSWERS = [
  'Not worth getting out of bed',
  'Not worth the travel',
  'Only if I was in the area and bored',
  'If I was already in the area',
  'Absolutely worth the trip',
] as const;

/** The points for each breaking answer, 1 to 9. Not even on both sides: a messy surf can still be surfed, one that dumps cannot. */
const BREAKING_POINTS = [1, 3, 3, 4, 5, 4, 2, 1, 1] as const;

/**
 * How good a surf's size and breaking were, 1 to 5: the worse of the two decides. Kept for analysis;
 * the app shows and ranks only by whether a surf was worth the trip.
 */
export const surfScore = ({ size, breaking }: Pick<RatingInput, 'size' | 'breaking'>): number =>
  Math.min(PERFECT - Math.abs(size - PERFECT), BREAKING_POINTS[breaking - 1]!);
