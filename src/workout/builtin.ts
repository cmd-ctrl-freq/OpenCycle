import type { Segment, Workout } from './types';

const steady = (min: number, p: number, label?: string): Segment => ({ durationS: min * 60, kind: 'steady', unit: 'ftp', start: p, end: p, label });
const ramp = (min: number, a: number, b: number, label?: string): Segment => ({ durationS: min * 60, kind: 'ramp', unit: 'ftp', start: a, end: b, label });

/** A small starter library, all zone 1-2 except the sweet spot session. */
export const BUILTIN_WORKOUTS: Workout[] = [
  {
    id: 'builtin:easy-20',
    name: 'Easy spin 20',
    description: 'A gentle 20 minutes, all zone 1-2. A good first ride to get used to ERG.',
    source: 'builtin',
    segments: [ramp(5, 0.4, 0.6, 'Warm-up'), steady(10, 0.6), ramp(5, 0.6, 0.4, 'Cool-down')],
    cues: [{ atS: 5, text: 'Settle into a comfortable cadence. ERG holds the power for you.' }],
  },
  {
    id: 'builtin:endurance-45',
    name: 'Endurance 45',
    description: '45 minutes of steady zone 2 with short cadence changes to stay fresh.',
    source: 'builtin',
    segments: [
      ramp(10, 0.45, 0.65, 'Warm-up'),
      steady(8, 0.65), steady(1, 0.6, 'Easy'), steady(8, 0.68), steady(1, 0.6, 'Easy'), steady(7, 0.65),
      ramp(10, 0.6, 0.4, 'Cool-down'),
    ],
    cues: [],
  },
  {
    id: 'builtin:sweetspot-3x8',
    name: 'Sweet spot 3×8',
    description: 'Three 8-minute blocks at 88% FTP with 4 minutes easy between. Harder: only if you feel good.',
    source: 'builtin',
    segments: [
      ramp(10, 0.45, 0.7, 'Warm-up'),
      steady(8, 0.88, 'Block 1/3'), steady(4, 0.55, 'Recovery'),
      steady(8, 0.88, 'Block 2/3'), steady(4, 0.55, 'Recovery'),
      steady(8, 0.88, 'Block 3/3'),
      ramp(8, 0.6, 0.4, 'Cool-down'),
    ],
    cues: [],
  },
];
