import { describe, expect, it } from 'vitest';
import { parseWorkoutFile } from '../src/workout/parse';
import { WorkoutParseError } from '../src/workout/types';
import { describeSegment, formatClock, positionAt, targetAt, totalDurationS, zoneOf } from '../src/workout/timeline';
import { BUILTIN_WORKOUTS } from '../src/workout/builtin';
import { allWorkouts, deleteWorkout, importWorkout, importedWorkouts, loadSettings, saveSettings } from '../src/workout/library';

const ZWO = `<?xml version="1.0" encoding="UTF-8"?>
<!-- exported by some tool -->
<workout_file>
  <author>Me &amp; You</author>
  <name>Test &lt;Session&gt;</name>
  <description>Warm up, intervals, cool down</description>
  <sportType>bike</sportType>
  <tags><tag name="test"/></tags>
  <workout>
    <Warmup Duration="300" PowerLow="0.40" PowerHigh="0.70" pace="0">
      <textevent timeoffset="10" message="Easy does it"/>
    </Warmup>
    <SteadyState Duration="120" Power="0.75" Cadence="90"/>
    <IntervalsT Repeat="3" OnDuration="60" OffDuration="30" OnPower="1.05" OffPower="0.5"/>
    <FreeRide Duration="60" FlatRoad="1"/>
    <SteadyState Duration="60" PowerLow="0.6" PowerHigh="0.7"/>
    <UnknownThing Duration="999"/>
    <Cooldown Duration='240' PowerLow='0.65' PowerHigh='0.35'/>
  </workout>
</workout_file>`;

const ERG = `[COURSE HEADER]
VERSION = 2
UNITS = ENGLISH
DESCRIPTION = Ramp and blocks
FILE NAME = blocks.erg
FTP = 250
MINUTES WATTS
[END COURSE HEADER]
[COURSE DATA]
0.00	100
5.00	150
5.00	200
7.50	200
7.50	120
10.00	120
[END COURSE DATA]
[COURSE TEXT]
30	Spin up	5
[END COURSE TEXT]
`;

const MRC = ERG.replace('MINUTES WATTS', 'MINUTES PERCENT').replace(/\t100\n/g, '\t50\n').replace(/\t150/, '\t60').replace(/\t200/g, '\t80').replace(/\t120/g, '\t55');

describe('.zwo parsing', () => {
  const w = parseWorkoutFile('test.zwo', ZWO, 'id1');

  it('reads metadata with entities decoded', () => {
    expect(w).toMatchObject({ id: 'id1', name: 'Test <Session>', author: 'Me & You', source: 'zwo' });
  });

  it('expands intervals, keeps free rides, skips unknown elements', () => {
    expect(w.segments.map((s) => [s.kind, s.durationS, s.label])).toEqual([
      ['ramp', 300, 'Warm-up'],
      ['steady', 120, undefined],
      ['steady', 60, 'Interval 1/3'], ['steady', 30, 'Recovery 1/3'],
      ['steady', 60, 'Interval 2/3'], ['steady', 30, 'Recovery 2/3'],
      ['steady', 60, 'Interval 3/3'], ['steady', 30, 'Recovery 3/3'],
      ['free', 60, 'Free ride'],
      ['steady', 60, undefined],
      ['ramp', 240, 'Cool-down'],
    ]);
    expect(totalDurationS(w)).toBe(1050);
    expect(w.segments[1].cadence).toBe(90);
    expect(w.segments[9].start).toBeCloseTo(0.65); // PowerLow/High on a steady state: midpoint
  });

  it('ramps from PowerLow to PowerHigh, so cooldowns descend', () => {
    expect(targetAt(w, 0, 200)).toBeCloseTo(80);
    expect(targetAt(w, 150, 200)).toBeCloseTo(110);
    const cdStart = 1050 - 240;
    expect(targetAt(w, cdStart, 200)).toBeCloseTo(130);
    expect(targetAt(w, 1049.9, 200)).toBeCloseTo(70, 0);
    expect(targetAt(w, 1050, 200)).toBeUndefined();
  });

  it('has no target during free ride and keeps cues', () => {
    const freeStart = 300 + 120 + 270;
    expect(targetAt(w, freeStart + 5, 200)).toBeUndefined();
    expect(w.cues).toEqual([{ atS: 10, text: 'Easy does it' }]);
  });

  it('rejects non-bike and broken files with a readable message', () => {
    expect(() => parseWorkoutFile('run.zwo', ZWO.replace('>bike<', '>run<'), 'x')).toThrow(/run workout/);
    expect(() => parseWorkoutFile('bad.zwo', '<html></html>', 'x')).toThrow(WorkoutParseError);
    expect(() => parseWorkoutFile('x.fit', 'binary', 'x')).toThrow(/\.zwo, \.erg and \.mrc/);
  });

  it('accepts percent values written as whole numbers', () => {
    const p = parseWorkoutFile('p.zwo', ZWO.replace('Power="0.75"', 'Power="75"'), 'x');
    expect(p.segments[1].start).toBeCloseTo(0.75);
  });
});

describe('.zwo odd files', () => {
  const wrap = (body: string, name = 'Odd') => `<workout_file><name>${name}</name><workout>${body}</workout></workout_file>`;

  it('reads unquoted attribute values instead of dropping the element', () => {
    const w = parseWorkoutFile('u.zwo', wrap('<SteadyState Duration=120 Power=0.6/><SteadyState Duration="60" Power=0.7 />'), 'u');
    expect(w.segments.map((x) => [x.durationS, x.start])).toEqual([[120, 0.6], [60, 0.7]]);
  });

  it('keeps an out-of-range character reference as text instead of failing the file', () => {
    const w = parseWorkoutFile('c.zwo', wrap('<SteadyState Duration="60" Power="0.6"/>', 'Bad &#x110000; ref &#65;'), 'c');
    expect(w.name).toBe('Bad &#x110000; ref A');
  });
});

describe('.erg / .mrc parsing', () => {
  it('reads .erg as absolute watts with steps and ramps', () => {
    const w = parseWorkoutFile('blocks.erg', ERG, 'e');
    expect(w.name).toBe('Ramp and blocks');
    expect(w.source).toBe('erg');
    expect(w.segments.map((s) => [s.kind, s.durationS, s.start, s.end])).toEqual([
      ['ramp', 300, 100, 150],
      ['steady', 150, 200, 200],
      ['steady', 150, 120, 120],
    ]);
    expect(targetAt(w, 150, 999)).toBeCloseTo(125); // FTP is irrelevant for watts
    expect(w.cues).toEqual([{ atS: 30, text: 'Spin up' }]);
  });

  it('reads .mrc as percent of FTP', () => {
    const w = parseWorkoutFile('blocks.mrc', MRC, 'm');
    expect(w.source).toBe('mrc');
    expect(w.segments[0]).toMatchObject({ unit: 'ftp', start: 0.5, end: 0.6 });
    expect(targetAt(w, 0, 200)).toBeCloseTo(100);
  });

  it('skips comment lines inside the course data', () => {
    const w = parseWorkoutFile('c.erg', ERG.replace('0.00\t100', '; warmup\n0.00\t100\n# note\n// another'), 'c');
    expect(w.segments).toHaveLength(3);
  });

  it('keeps numbers inside space-separated cue text', () => {
    const w = parseWorkoutFile('n.erg', ERG.replace('30\tSpin up\t5', '30 Spin up to 95\n60\tHold 90 rpm\t10'), 'n');
    expect(w.cues).toEqual([{ atS: 30, text: 'Spin up to 95' }, { atS: 60, text: 'Hold 90 rpm' }]);
  });

  it('rejects time going backwards', () => {
    expect(() => parseWorkoutFile('b.erg', ERG.replace('7.50\t120', '4.00\t120'), 'b')).toThrow(/backwards/);
  });
});

describe('timeline helpers', () => {
  it('finds positions, zones and labels', () => {
    const w = BUILTIN_WORKOUTS[0];
    expect(positionAt(w, 301)).toMatchObject({ index: 1, offsetS: 1, remainingS: 599 });
    expect(zoneOf(0.5)).toBe(1);
    expect(zoneOf(0.6)).toBe(2);
    expect(zoneOf(0.88)).toBe(3);
    expect(zoneOf(1.0)).toBe(4);
    expect(describeSegment(w.segments[0], 200)).toBe('Warm-up: 5:00 80→120 W');
    expect(formatClock(3725)).toBe('1:02:05');
    // intensity scales % FTP and absolute watts alike, as the player does
    expect(describeSegment(w.segments[0], 200, 0.9)).toBe('Warm-up: 5:00 72→108 W');
    expect(describeSegment({ durationS: 90.5, kind: 'steady', unit: 'watts', start: 200, end: 200 }, 250, 0.9)).toBe('1:31 @ 180 W');
    expect(formatClock(65)).toBe('1:05');
  });

  it('built-in easy workouts stay in zone 1-2', () => {
    for (const w of BUILTIN_WORKOUTS.slice(0, 2))
      for (const s of w.segments) expect(Math.max(s.start ?? 0, s.end ?? 0)).toBeLessThanOrEqual(0.75);
  });
});

describe('local library', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it('imports, lists and deletes workouts, and stores settings', () => {
    const s = mem();
    const w = importWorkout('blocks.erg', ERG, s);
    expect(importedWorkouts(s).map((x) => x.name)).toEqual(['Ramp and blocks']);
    expect(allWorkouts(s)).toHaveLength(BUILTIN_WORKOUTS.length + 1);
    deleteWorkout(w.id, s);
    expect(importedWorkouts(s)).toEqual([]);
    saveSettings({ ftpW: 210 }, s);
    expect(loadSettings(s)).toEqual({ ftpW: 210 });
  });

  it('skips malformed saved entries instead of failing the whole list', () => {
    const s = mem();
    const good = importWorkout('blocks.erg', ERG, s);
    const noCues = { id: 'nc', name: 'No cues', source: 'custom', segments: [{ durationS: 60, kind: 'free', unit: 'ftp' }] };
    s.setItem('opencycle.workouts.v1', JSON.stringify([
      null, 3, 'x', {}, { id: 'a', name: 'No segments', segments: [] },
      { id: 'b', name: 'Bad segment', segments: [{ durationS: 60, kind: 'steady', unit: 'ftp' }] },
      good, noCues,
    ]));
    expect(importedWorkouts(s).map((w) => w.id)).toEqual([good.id, 'nc']);
    expect(importedWorkouts(s)[1].cues).toEqual([]);
  });

  it('does not store files that fail to parse', () => {
    const s = mem();
    expect(() => importWorkout('x.zwo', 'nope', s)).toThrow();
    expect(importedWorkouts(s)).toEqual([]);
  });
});
