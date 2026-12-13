import { totalDurationS } from './timeline';
import type { Workout } from './types';

/** Workout length ranges in 30-minute steps. Each range includes its lower bound: a 90-minute ride is "90+". */
export type LengthFilter = 'any' | 'under30' | '30-60' | '60-90' | '90+';

export const LENGTH_FILTERS: [LengthFilter, string, number, number][] = [
  ['any', 'Any length', 0, Infinity],
  ['under30', 'Under 30 min', 0, 30],
  ['30-60', '30–60 min', 30, 60],
  ['60-90', '60–90 min', 60, 90],
  ['90+', '90+ min', 90, Infinity],
];

export function matchesLength(w: Workout, f: LengthFilter): boolean {
  const [, , lo, hi] = LENGTH_FILTERS.find(([k]) => k === f)!;
  const min = totalDurationS(w) / 60;
  return min >= lo && min < hi;
}
