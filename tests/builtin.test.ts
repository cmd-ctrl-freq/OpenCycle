import { describe, expect, it } from 'vitest';
import { BUILTIN_WORKOUTS, CATEGORY_LABEL } from '../src/workout/builtin';
import { totalDurationS } from '../src/workout/timeline';
import type { Segment, WorkoutCategory } from '../src/workout/types';
import { LENGTH_FILTERS, matchesLength } from '../src/workout/lengthFilter';

const peak = (s: Segment) => Math.max(s.start ?? 0, s.end ?? 0);
const isWork = (s: Segment) => !/^(Warm-up|Cool-down)/.test(s.label ?? '');

/** Highest target outside warm-up and cool-down, per category: the zone the session is meant to work in. */
const ZONE: Record<WorkoutCategory, [number, number]> = {
  recovery: [0.4, 0.55],
  endurance: [0.56, 0.8],
  tempo: [0.76, 0.9],
  sweetspot: [0.84, 0.94],
  threshold: [0.91, 1.05],
  vo2max: [1.05, 1.25],
  anaerobic: [0.95, 1.5],
};

describe('built-in workout library', () => {
  it('has unique ids and full library information', () => {
    const ids = BUILTIN_WORKOUTS.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(BUILTIN_WORKOUTS.length).toBeGreaterThanOrEqual(30);
    for (const w of BUILTIN_WORKOUTS) {
      expect(w.info, w.name).toBeDefined();
      expect(CATEGORY_LABEL[w.info!.category]).toBeDefined();
      expect(w.info!.basis.length, w.name).toBeGreaterThan(10);
      expect(w.description, w.name).toBeTruthy();
    }
    for (const c of Object.keys(CATEGORY_LABEL)) expect(BUILTIN_WORKOUTS.some((w) => w.info?.category === c), c).toBe(true);
  });

  it('only uses ERG-friendly segments: % FTP targets, nothing shorter than 20 s', () => {
    for (const w of BUILTIN_WORKOUTS)
      for (const s of w.segments) {
        expect(s.kind, w.name).not.toBe('free');
        expect(s.unit).toBe('ftp');
        expect(s.durationS, `${w.name} ${s.label}`).toBeGreaterThanOrEqual(20);
        expect(peak(s)).toBeLessThanOrEqual(1.3);
      }
  });

  it('works in the zone its category says', () => {
    for (const w of BUILTIN_WORKOUTS) {
      const [lo, hi] = ZONE[w.info!.category];
      const top = Math.max(...w.segments.filter(isWork).map(peak));
      expect(top, w.name).toBeGreaterThanOrEqual(lo);
      expect(top, w.name).toBeLessThanOrEqual(hi);
    }
  });

  it('warms up first and cools down last', () => {
    for (const w of BUILTIN_WORKOUTS) {
      expect(w.segments[0].label, w.name).toBe('Warm-up');
      expect(w.segments.at(-1)!.label, w.name).toBe('Cool-down');
      expect(peak(w.segments[0])).toBeLessThanOrEqual(0.7);
    }
  });

  it('lasts as long as the name says for timed rides', () => {
    for (const w of BUILTIN_WORKOUTS) {
      const m = /^(?:Easy spin|Recovery spin|Endurance|Progressive endurance|Endurance with tempo) (\d+)$/.exec(w.name);
      if (m) expect(totalDurationS(w), w.name).toBe(Number(m[1]) * 60);
    }
  });

  it('has the sets and interval lengths its name says', () => {
    let checked = 0;
    for (const w of BUILTIN_WORKOUTS) {
      const m = /(\d+)×(\d+)$/.exec(w.name);
      if (!m || m[1] === '1' || /Criss-cross|Over-unders|surging/.test(w.name)) continue;
      const work = w.segments.filter((s) => /^(Interval|Block) \d+\/\d+$/.test(s.label ?? ''));
      expect(work.length, w.name).toBe(Number(m[1]));
      for (const s of work) expect(s.durationS, w.name).toBe(Number(m[2]) * 60);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(15);
  });

  it('builds the nested sessions correctly', () => {
    const get = (id: string) => BUILTIN_WORKOUTS.find((w) => w.id === id)!;
    const ou = get('builtin:over-under-3x12').segments.filter((s) => /^Interval/.test(s.label ?? ''));
    expect(ou).toHaveLength(24);
    expect(ou.reduce((a, s) => a + s.durationS, 0)).toBe(36 * 60);
    const thirty = get('builtin:vo2-30-30').segments.filter((s) => / on \d+\/10$/.test(s.label ?? ''));
    expect(thirty).toHaveLength(20);
    expect(thirty.every((s) => s.durationS === 30 && s.start === 1.2)).toBe(true);
    const forty = get('builtin:vo2-40-20').segments.filter((s) => / on \d+\/10$/.test(s.label ?? ''));
    expect(forty).toHaveLength(30);
    const surges = get('builtin:vo2-surging-6x5').segments.filter((s) => /surge$/.test(s.label ?? ''));
    expect(surges).toHaveLength(18);
    const reps = get('builtin:vo2-surging-6x5').segments.filter((s) => /^Interval/.test(s.label ?? ''));
    expect(reps.reduce((a, s) => a + s.durationS, 0)).toBe(30 * 60);
  });

  it('uses no workout names from commercial platforms', () => {
    const text = JSON.stringify(BUILTIN_WORKOUTS).toLowerCase();
    const branded = ['carson', 'antelope', 'galena', 'lamarck', 'bear creek', 'ritter', 'icefall', 'spencer', 'kaiser',
      'vandever', 'dicks', 'pettit', 'andrews', 'baxter', 'brasted', 'mount field', 'mills', 'geiger', 'eichorn',
      'bald knob', 'gorby', "jon's mix", 'full frontal', 'half is easy', 'the rookie', 'sufferfest', 'trainerroad workout'];
    for (const b of branded) expect(text.includes(b), b).toBe(false);
  });
});

describe('length filter', () => {
  const mk = (min: number) => ({ id: 'x', name: 'x', source: 'builtin' as const, cues: [], segments: [{ durationS: min * 60, kind: 'steady' as const, unit: 'ftp' as const, start: 0.5, end: 0.5 }] });
  it('puts each length in one 30-minute range, lower bound included', () => {
    const cases: [number, string][] = [[20, 'under30'], [29.9, 'under30'], [30, '30-60'], [59, '30-60'], [60, '60-90'], [89, '60-90'], [90, '90+'], [180, '90+']];
    for (const [min, want] of cases)
      for (const [f] of LENGTH_FILTERS) expect(matchesLength(mk(min), f), `${min} min in ${f}`).toBe(f === want || f === 'any');
  });
  it('every range has built-in workouts', () => {
    for (const [f] of LENGTH_FILTERS) expect(BUILTIN_WORKOUTS.some((w) => matchesLength(w, f)), f).toBe(true);
  });
});
