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

/** How good a surf was, 1 to 5: whichever of its size and its breaking was further from perfect decides. */
export const surfScore = ({ size, breaking }: Pick<RatingInput, 'size' | 'breaking'>): number =>
  PERFECT - Math.max(Math.abs(size - PERFECT), Math.abs(breaking - PERFECT));
