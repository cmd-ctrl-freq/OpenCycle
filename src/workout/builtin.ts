/**
 * Built-in workouts.
 *
 * These are the standard sessions that coaching texts, exercise-science studies and training forums agree on,
 * written from their generic structure (sets, reps, % FTP). Names, descriptions and cues are our own. No file from
 * a commercial platform was copied, and no platform's workout names are used (a test checks this). Each workout's
 * `info.basis` names the study, book or convention behind it; targets are a pick inside the ranges those sources give.
 *
 * Only sessions that suit ERG on a trainer that needs ~3-4 s to settle are here. All-out sprints, Tabata and
 * self-paced FTP tests need resistance mode and are left out until the app has it.
 */
import type { Segment, Workout, WorkoutCategory, WorkoutInfo } from './types';

const steadyS = (s: number, p: number, label?: string): Segment => ({ durationS: s, kind: 'steady', unit: 'ftp', start: p, end: p, label });
const steady = (min: number, p: number, label?: string) => steadyS(min * 60, p, label);
const ramp = (min: number, a: number, b: number, label?: string): Segment => ({ durationS: min * 60, kind: 'ramp', unit: 'ftp', start: a, end: b, label });

/** `n` work intervals, each followed by `rest` except the last. Labels read "Interval 2/5" and "Recovery". */
function reps(n: number, work: (label: string) => Segment[], rest: Segment[], name = 'Interval'): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i <= n; i++) {
    out.push(...work(`${name} ${i}/${n}`));
    if (i < n) out.push(...rest);
  }
  return out;
}
const rec = (min: number, p = 0.5) => [steady(min, p, 'Recovery')];

const WU_EASY = () => [ramp(10, 0.45, 0.65, 'Warm-up')];
const WU_STD = () => [ramp(10, 0.45, 0.7, 'Warm-up'), steady(3, 0.75, 'Warm-up'), steady(2, 0.55, 'Warm-up')];
/** For threshold and harder: three 1-minute openers so the first interval doesn't come as a shock. */
const WU_HARD = () => [
  ramp(10, 0.45, 0.7, 'Warm-up'),
  ...reps(3, (l) => [steady(1, 1.05, `Warm-up · ${l}`)], [steady(1, 0.5, 'Warm-up')], 'opener'),
  steady(4, 0.5, 'Warm-up'),
];
const CD_STD = () => [ramp(10, 0.6, 0.4, 'Cool-down')];
const CD_SHORT = () => [ramp(5, 0.55, 0.4, 'Cool-down')];

const info = (category: WorkoutCategory, difficulty: WorkoutInfo['difficulty'], basis: string, note?: string): WorkoutInfo =>
  ({ category, difficulty, basis, note });

const COGGAN = 'Coggan power levels (Allen & Coggan, Training and Racing with a Power Meter)';
const SWEET_SPOT = 'Sweet spot, 88-94% FTP (TrainerRoad, TrainingPeaks; FasCat, who coined the term, use 84-97%)';
const SHORT_STEPS = 'Short intervals: the trainer needs a few seconds to change power, so the start of each one feels soft. Spin your cadence up just before it starts.';

type Def = Omit<Workout, 'source' | 'cues'> & { cues?: Workout['cues'] };
const def = (w: Def): Workout => ({ source: 'builtin', cues: [], ...w });

export const BUILTIN_WORKOUTS: Workout[] = [
  // --- Getting started (kept from the first release; ride history and tests refer to these ids) ---
  def({
    id: 'builtin:easy-20',
    name: 'Easy spin 20',
    description: 'A gentle 20 minutes, all zone 1-2. A good first ride to get used to ERG.',
    info: info('endurance', 1, COGGAN),
    segments: [ramp(5, 0.4, 0.6, 'Warm-up'), steady(10, 0.6), ramp(5, 0.6, 0.4, 'Cool-down')],
    cues: [{ atS: 5, text: 'Settle into a comfortable cadence. ERG holds the power for you.' }],
  }),
  def({
    id: 'builtin:endurance-45',
    name: 'Endurance 45',
    description: '45 minutes of steady zone 2 with short easy breaks to stay fresh.',
    info: info('endurance', 1, COGGAN),
    segments: [
      ramp(10, 0.45, 0.65, 'Warm-up'),
      steady(8, 0.65), steady(1, 0.6, 'Easy'), steady(8, 0.68), steady(1, 0.6, 'Easy'), steady(7, 0.65),
      ramp(10, 0.6, 0.4, 'Cool-down'),
    ],
  }),
  def({
    id: 'builtin:sweetspot-3x8',
    name: 'Sweet spot 3×8',
    description: 'Three 8-minute blocks at 88% FTP with 4 minutes easy between. A gentle way into sweet spot.',
    info: info('sweetspot', 2, SWEET_SPOT),
    segments: [
      ramp(10, 0.45, 0.7, 'Warm-up'),
      ...reps(3, (l) => [steady(8, 0.88, l)], [steady(4, 0.55, 'Recovery')], 'Block'),
      ramp(8, 0.6, 0.4, 'Cool-down'),
    ],
  }),

  // --- Recovery ---
  def({
    id: 'builtin:recovery-30',
    name: 'Recovery spin 30',
    description: 'Half an hour of very easy spinning at 50% FTP. It should feel too easy; that is the point.',
    info: info('recovery', 1, `${COGGAN}: active recovery is below 55% FTP`),
    segments: [ramp(5, 0.4, 0.5, 'Warm-up'), steady(20, 0.5), ramp(5, 0.5, 0.4, 'Cool-down')],
  }),
  def({
    id: 'builtin:recovery-45',
    name: 'Recovery spin 45',
    description: 'The longer recovery spin: 35 minutes at 50% FTP between a short warm-up and cool-down.',
    info: info('recovery', 1, `${COGGAN}: active recovery is below 55% FTP`),
    segments: [ramp(5, 0.4, 0.5, 'Warm-up'), steady(35, 0.5), ramp(5, 0.5, 0.4, 'Cool-down')],
  }),

  // --- Endurance (zone 2) ---
  def({
    id: 'builtin:endurance-60',
    name: 'Endurance 60',
    description: 'An hour of steady zone 2 at 65% FTP. You should be able to talk in full sentences throughout.',
    info: info('endurance', 1, `${COGGAN}: endurance is 56-75% FTP; ride low in the band`),
    segments: [ramp(10, 0.45, 0.62, 'Warm-up'), steady(45, 0.65), ...CD_SHORT()],
  }),
  def({
    id: 'builtin:endurance-90',
    name: 'Endurance 90',
    description: '75 minutes of zone 2 at 65% FTP. Bring a bottle and some food.',
    info: info('endurance', 1, `${COGGAN}: endurance is 56-75% FTP`),
    segments: [ramp(10, 0.45, 0.62, 'Warm-up'), steady(75, 0.65), ...CD_SHORT()],
  }),
  def({
    id: 'builtin:endurance-120',
    name: 'Endurance 120',
    description: 'A long zone 2 ride: 105 minutes at 65% FTP. Eat and drink from the start.',
    info: info('endurance', 2, `${COGGAN}: endurance is 56-75% FTP; progress endurance by adding time`),
    segments: [ramp(10, 0.45, 0.62, 'Warm-up'), steady(105, 0.65), ...CD_SHORT()],
  }),
  def({
    id: 'builtin:endurance-progressive-120',
    name: 'Progressive endurance 120',
    description: 'Two hours of zone 2 that steps up from 63% to 70% FTP for the second half.',
    info: info('endurance', 2, `${COGGAN}: endurance is 56-75% FTP`),
    segments: [ramp(10, 0.45, 0.62, 'Warm-up'), steady(50, 0.63), steady(55, 0.7), ...CD_SHORT()],
  }),
  def({
    id: 'builtin:endurance-tempo-90',
    name: 'Endurance with tempo 90',
    description: 'Zone 2 riding with two 20-minute tempo blocks at 80% FTP.',
    info: info('endurance', 2, `${COGGAN}: endurance 56-75%, tempo 76-90% FTP`),
    segments: [
      ...WU_EASY(), steady(20, 0.65),
      steady(20, 0.8, 'Tempo 1/2'), steady(5, 0.65), steady(20, 0.8, 'Tempo 2/2'), steady(10, 0.65),
      ...CD_SHORT(),
    ],
  }),

  // --- Tempo ---
  def({
    id: 'builtin:tempo-3x15',
    name: 'Tempo 3×15',
    description: 'Three 15-minute blocks at 82% FTP with 5 minutes easy between. Steady, "comfortably hard" work.',
    info: info('tempo', 2, `${COGGAN}: tempo is 76-90% FTP`),
    segments: [...WU_STD(), ...reps(3, (l) => [steady(15, 0.82, l)], rec(5, 0.55)), ...CD_STD()],
  }),
  def({
    id: 'builtin:tempo-2x20',
    name: 'Tempo 2×20',
    description: 'Two 20-minute blocks at 82% FTP with 5 minutes easy between.',
    info: info('tempo', 2, `${COGGAN}: tempo is 76-90% FTP`),
    segments: [...WU_STD(), ...reps(2, (l) => [steady(20, 0.82, l)], rec(5, 0.55)), ...CD_STD()],
  }),

  // --- Sweet spot ---
  def({
    id: 'builtin:ss-3x10',
    name: 'Sweet spot 3×10',
    description: 'The usual first sweet spot session: three 10-minute blocks at 88% FTP, 5 minutes easy between.',
    info: info('sweetspot', 2, SWEET_SPOT, 'Progression: 3×10 → 6×6 → 3×15 → 2×20 → 3×20 → 1×45, then raise power toward 93%.'),
    segments: [...WU_STD(), ...reps(3, (l) => [steady(10, 0.88, l)], rec(5)), ...CD_STD()],
  }),
  def({
    id: 'builtin:ss-6x6',
    name: 'Sweet spot 6×6',
    description: 'Six 6-minute blocks at 90% FTP with only 2 minutes between.',
    info: info('sweetspot', 3, SWEET_SPOT),
    segments: [...WU_STD(), ...reps(6, (l) => [steady(6, 0.9, l)], rec(2)), ...CD_STD()],
  }),
  def({
    id: 'builtin:ss-3x15',
    name: 'Sweet spot 3×15',
    description: 'Three 15-minute blocks at 90% FTP, 5 minutes easy between.',
    info: info('sweetspot', 3, SWEET_SPOT),
    segments: [...WU_STD(), ...reps(3, (l) => [steady(15, 0.9, l)], rec(5)), ...CD_STD()],
  }),
  def({
    id: 'builtin:ss-2x20',
    name: 'Sweet spot 2×20',
    description: 'The classic: two 20-minute blocks at 90% FTP with 8 minutes easy between.',
    info: info('sweetspot', 3, SWEET_SPOT, 'When 2×20 at 93% feels easy, it is time to retest your FTP.'),
    segments: [...WU_STD(), ...reps(2, (l) => [steady(20, 0.9, l)], rec(8)), ...CD_STD()],
  }),
  def({
    id: 'builtin:ss-3x20',
    name: 'Sweet spot 3×20',
    description: 'Three 20-minute blocks at 90% FTP, 8 minutes easy between. A big session.',
    info: info('sweetspot', 4, SWEET_SPOT),
    segments: [...WU_STD(), ...reps(3, (l) => [steady(20, 0.9, l)], rec(8)), ...CD_STD()],
  }),
  def({
    id: 'builtin:ss-1x45',
    name: 'Sweet spot 1×45',
    description: 'One unbroken 45 minutes at 88% FTP. Mostly a test of focus.',
    info: info('sweetspot', 4, SWEET_SPOT),
    segments: [...WU_STD(), steady(45, 0.88, 'Sweet spot'), ...CD_STD()],
  }),

  // --- Threshold ---
  def({
    id: 'builtin:thr-5x8',
    name: 'Threshold 5×8',
    description: 'Five 8-minute intervals at 98% FTP with 4 minutes easy. A good first threshold session.',
    info: info('threshold', 3, `${COGGAN}: threshold is 91-105% FTP`),
    segments: [...WU_HARD(), ...reps(5, (l) => [steady(8, 0.98, l)], rec(4)), ...CD_STD()],
  }),
  def({
    id: 'builtin:thr-4x10',
    name: 'Threshold 4×10',
    description: 'Four 10-minute intervals at 98% FTP with 4 minutes easy.',
    info: info('threshold', 3, `${COGGAN}: threshold is 91-105% FTP`),
    segments: [...WU_HARD(), ...reps(4, (l) => [steady(10, 0.98, l)], rec(4)), ...CD_STD()],
  }),
  def({
    id: 'builtin:thr-2x20',
    name: 'Threshold 2×20',
    description: 'The standard threshold session: two 20-minute intervals at 95% FTP with 5 minutes easy.',
    info: info('threshold', 4, `${COGGAN}: threshold is 91-105% FTP; 2×20 is a long-standing coaching staple`,
      'Progression: raise to 97%, then 2×25, then 2×20 at 100% or 3×20.'),
    segments: [...WU_HARD(), ...reps(2, (l) => [steady(20, 0.95, l)], rec(5)), ...CD_STD()],
  }),
  def({
    id: 'builtin:thr-1x30',
    name: 'Threshold 1×30',
    description: 'Thirty unbroken minutes at 93% FTP.',
    info: info('threshold', 4, `${COGGAN}: threshold is 91-105% FTP`),
    segments: [...WU_HARD(), steady(30, 0.93, 'Threshold'), ...CD_STD()],
  }),
  def({
    id: 'builtin:over-under-3x12',
    name: 'Over-unders 3×12',
    description: 'Three 12-minute intervals that alternate 2 minutes at 95% FTP with 1 minute at 105%. 5 minutes easy between.',
    info: info('threshold', 4, `${COGGAN}; over-unders are a common coaching session (no single founding study)`),
    segments: [
      ...WU_HARD(),
      ...reps(3, (l) => reps(4, (u) => [steady(2, 0.95, `${l} · ${u}`), steady(1, 1.05, `${l} · over`)], [], 'under'), rec(5)),
      ...CD_STD(),
    ],
  }),
  def({
    id: 'builtin:criss-cross-3x10',
    name: 'Criss-cross 3×10',
    description: 'Three 10-minute intervals at 85% FTP with two 1-minute lifts to 105% in each. 5 minutes easy between.',
    info: info('threshold', 3, `${COGGAN}; a common coaching session`),
    segments: [
      ...WU_STD(),
      ...reps(3, (l) => [steady(3, 0.85, l), steady(1, 1.05, `${l} · lift`), steady(4, 0.85, l), steady(1, 1.05, `${l} · lift`), steady(1, 0.85, l)], rec(5)),
      ...CD_STD(),
    ],
  }),

  // --- VO2max ---
  def({
    id: 'builtin:vo2-4x8',
    name: 'VO2max 4×8',
    description: 'Four 8-minute intervals at 105% FTP with 2 minutes easy. Long VO2max work.',
    info: info('vo2max', 4,
      'Seiler et al. 2013, Scand J Med Sci Sports 23:74-83 (4×8 min gave the largest gains). The study rode at maximal sustainable effort; 105% FTP is the usual translation.',
      'If 2 minutes of rest is not enough, take 3-4. Progression: 4×6 → 4×8 → 5×8.'),
    segments: [...WU_HARD(), ...reps(4, (l) => [steady(8, 1.05, l)], rec(2)), ...CD_STD()],
  }),
  def({
    id: 'builtin:vo2-5x5',
    name: 'VO2max 5×5',
    description: 'Five 5-minute intervals at 110% FTP with 3 minutes easy.',
    info: info('vo2max', 4, `${COGGAN}: VO2max is 106-120% FTP; 5×5 is a long-standing coaching staple`),
    segments: [...WU_HARD(), ...reps(5, (l) => [steady(5, 1.1, l)], rec(3)), ...CD_STD()],
  }),
  def({
    id: 'builtin:vo2-4x4',
    name: 'VO2max 4×4',
    description: 'Four 4-minute intervals at 113% FTP with 3 minutes easy.',
    info: info('vo2max', 4,
      'Helgerud et al. 2007, Med Sci Sports Exerc 39:665-671 (4×4 min at 90-95% HRmax, 3 min recovery; a running study, adapted for cycling).',
      'Progression: 4×4 → 5×4 → 6×4.'),
    segments: [...WU_HARD(), ...reps(4, (l) => [steady(4, 1.13, l)], rec(3)), ...CD_STD()],
  }),
  def({
    id: 'builtin:vo2-5x3',
    name: 'VO2max 5×3',
    description: 'Five 3-minute intervals at 118% FTP with 3 minutes easy. Short and hard.',
    info: info('vo2max', 4, `${COGGAN}: VO2max is 106-120% FTP`),
    segments: [...WU_HARD(), ...reps(5, (l) => [steady(3, 1.18, l)], rec(3)), ...CD_STD()],
  }),
  def({
    id: 'builtin:vo2-surging-6x5',
    name: 'VO2max surging 6×5',
    description: 'Six 5-minute intervals at 100% FTP, each with three 30-second surges to 125%. 2.5 minutes easy between.',
    info: info('vo2max', 4,
      'Bossi et al. 2020, Int J Sports Physiol Perform 15:982-989 (varied-intensity intervals kept riders near VO2max longer at the same average power; run in ERG).',
      'The study used % of maximal aerobic power; 125% / 100% FTP is an approximate translation.'),
    segments: [
      ...WU_HARD(),
      ...reps(6, (l) => [
        steadyS(30, 1.25, `${l} · surge`), steady(1, 1.0, l), steadyS(30, 1.25, `${l} · surge`), steady(1, 1.0, l),
        steadyS(30, 1.25, `${l} · surge`), steadyS(90, 1.0, l),
      ], [steadyS(150, 0.4, 'Recovery')]),
      ...CD_STD(),
    ],
  }),
  def({
    id: 'builtin:vo2-30-30',
    name: '30/30 intervals',
    description: 'Two sets of ten: 30 seconds at 120% FTP, 30 seconds at 50%. 5 minutes easy between sets.',
    info: info('vo2max', 4,
      'Billat et al. 2000, Eur J Appl Physiol 81:188-196 (30 s at vVO2max / 30 s at 50%; a running study, widely adapted for cycling).',
      `${SHORT_STEPS} Progression: 1×12 → 2×10 → 3×10.`),
    segments: [
      ...WU_HARD(),
      ...reps(2, (l) => reps(10, (u) => [steadyS(30, 1.2, `${l} · ${u}`), steadyS(30, 0.5, `${l} · off`)], [], 'on'), rec(5), 'Set'),
      ...CD_STD(),
    ],
  }),
  def({
    id: 'builtin:vo2-40-20',
    name: '40/20 intervals',
    description: 'Three sets of ten: 40 seconds at 120% FTP, 20 seconds at 50%. 5 minutes easy between sets. Very hard.',
    info: info('vo2max', 5, `${COGGAN}; a common coaching micro-interval session`, SHORT_STEPS),
    segments: [
      ...WU_HARD(),
      ...reps(3, (l) => reps(10, (u) => [steadyS(40, 1.2, `${l} · ${u}`), steadyS(20, 0.5, `${l} · off`)], [], 'on'), rec(5, 0.55), 'Set'),
      ...CD_STD(),
    ],
  }),

  // --- Anaerobic and race prep ---
  def({
    id: 'builtin:anaerobic-8x1',
    name: 'Anaerobic 8×1',
    description: 'Eight 1-minute efforts at 130% FTP with 3 minutes easy between. Close to maximal.',
    info: info('anaerobic', 5, `${COGGAN}: anaerobic capacity is 121-150% FTP`),
    segments: [...WU_HARD(), ...reps(8, (l) => [steady(1, 1.3, l)], rec(3, 0.45)), ...CD_STD()],
  }),
  def({
    id: 'builtin:openers',
    name: 'Pre-race openers',
    description: 'For the day before a race: two 5-minute efforts at 95% FTP and three 30-second lifts. You should feel better after than before.',
    info: info('anaerobic', 2, 'Common coaching practice: a short session with a few hard efforts about 24 hours before racing'),
    segments: [
      ...WU_EASY(),
      ...reps(2, (l) => [steady(5, 0.95, l)], [steady(5, 0.55, 'Easy')], 'Effort'),
      steady(5, 0.55, 'Easy'),
      ...reps(3, (l) => [steadyS(30, 1.2, l)], [steady(2, 0.5, 'Easy')], 'Lift'),
      steady(2, 0.5, 'Easy'),
      ...CD_SHORT(),
    ],
  }),
];

export const CATEGORY_LABEL: Record<WorkoutCategory, string> = {
  recovery: 'Recovery',
  endurance: 'Endurance',
  tempo: 'Tempo',
  sweetspot: 'Sweet spot',
  threshold: 'Threshold',
  vo2max: 'VO2max',
  anaerobic: 'Anaerobic & race prep',
};
