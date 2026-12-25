/** What a size score says about the surf, for the person who scored it. */
export interface SizeBand {
  name: 'small' | 'perfect' | 'big';
  label: string;
  scores: readonly number[];
}

export const SIZE_BANDS: readonly SizeBand[] = [
  { name: 'small', label: 'Too small', scores: [1, 2, 3] },
  { name: 'perfect', label: 'Perfect size', scores: [4, 5, 6] },
  { name: 'big', label: 'Too big', scores: [7, 8, 9] },
];
export const MAX_SIZE_FIT = 9;

const PERFECT = 5;

export const sizeBand = (sizeFit: number): SizeBand => SIZE_BANDS.find((band) => band.scores.includes(sizeFit))!;

/** How far a size score is from the middle of perfect, either way. */
export const sizeMiss = (sizeFit: number): number => Math.abs(sizeFit - PERFECT);
