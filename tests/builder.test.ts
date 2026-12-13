import { describe, expect, it } from 'vitest';
import {
  blocksFromWorkout, compile, docDurationS, newBlock, normalize, toWorkout, toZwo, zoneSeconds, type Block, type BuilderDoc,
} from '../src/workout/builder';
import { BUILTIN_WORKOUTS } from '../src/workout/builtin';
import { parseWorkoutFile } from '../src/workout/parse';
import { totalDurationS } from '../src/workout/timeline';

const doc: BuilderDoc = {
  name: 'Mine <& "yours">',
  description: 'Test & check',
  blocks: [
    { id: 'a', kind: 'ramp', durationS: 600, from: 0.45, to: 0.7 },
    { id: 'b', kind: 'intervals', repeat: 3, onS: 180, onPower: 1.05, offS: 120, offPower: 0.5 },
    { id: 'c', kind: 'steady', durationS: 300, power: 0.88 },
    { id: 'd', kind: 'free', durationS: 120 },
    { id: 'e', kind: 'ramp', durationS: 300, from: 0.6, to: 0.4 },
  ],
};

describe('workout builder model', () => {
  it('compiles blocks into segments, expanding interval sets', () => {
    const segs = compile(doc.blocks);
    expect(segs).toHaveLength(1 + 6 + 1 + 1 + 1);
    expect(segs[1]).toMatchObject({ durationS: 180, kind: 'steady', start: 1.05, label: 'Interval 1/3' });
    expect(segs[2]).toMatchObject({ durationS: 120, start: 0.5, label: 'Recovery 1/3' });
    expect(segs[8]).toMatchObject({ kind: 'free', durationS: 120 });
    expect(docDurationS(doc)).toBe(600 + 3 * 300 + 300 + 120 + 300);
    const w = toWorkout(doc, 'user:x');
    expect(totalDurationS(w)).toBe(docDurationS(doc));
    expect(w).toMatchObject({ id: 'user:x', source: 'custom', name: 'Mine <& "yours">' });
    expect(w.builder).toBe(doc);
  });

  it('keeps numbers inside the limits', () => {
    expect(normalize({ id: 'x', kind: 'steady', durationS: 2, power: 9 })).toMatchObject({ durationS: 10, power: 2 });
    expect(normalize({ id: 'x', kind: 'steady', durationS: NaN, power: 1.234 })).toMatchObject({ durationS: 10, power: 1.23 });
    expect(normalize({ id: 'x', kind: 'intervals', repeat: 0, onS: 99999, onPower: 0.1, offS: 30.4, offPower: 0.5 }))
      .toMatchObject({ repeat: 1, onS: 4 * 3600, onPower: 0.3, offS: 30 });
    for (const k of ['steady', 'ramp', 'free', 'intervals'] as const) { const b = newBlock(k); expect(normalize(b)).toEqual(b); }
  });

  it('exports .zwo that reads back to the same ride', () => {
    const xml = toZwo(doc);
    expect(xml).toContain('<name>Mine &lt;&amp; &quot;yours&quot;&gt;</name>');
    const back = parseWorkoutFile('mine.zwo', xml, 'id');
    expect(back.name).toBe(doc.name);
    expect(back.description).toBe('Test & check');
    const strip = (s: ReturnType<typeof compile>) => s.map(({ durationS, kind, start, end }) => ({ durationS, kind, start, end }));
    expect(strip(back.segments)).toEqual(strip(compile(doc.blocks)));
  });

  it('turns an existing workout back into blocks, folding repeated on/off pairs', () => {
    const w = toWorkout(doc, 'id');
    const plain = { ...w, builder: undefined };
    const blocks = blocksFromWorkout(plain);
    expect(blocks.map((b) => b.kind)).toEqual(['ramp', 'intervals', 'steady', 'free', 'ramp']);
    expect(blocks[1]).toMatchObject({ repeat: 3, onS: 180, onPower: 1.05, offS: 120, offPower: 0.5 });
    expect(compile(blocks).map((s) => s.durationS)).toEqual(w.segments.map((s) => s.durationS));
    // a builder workout reopens with its own blocks, under fresh ids
    const again = blocksFromWorkout(w);
    expect(again.map(({ id: _, ...rest }) => rest)).toEqual(doc.blocks.map(({ id: _, ...rest }) => rest));
    expect(again[0].id).not.toBe('a');
  });

  it('copies every built-in workout without changing what is ridden', () => {
    for (const w of BUILTIN_WORKOUTS) {
      const segs = compile(blocksFromWorkout(w));
      expect(segs.map((s) => [s.durationS, s.kind === 'free' ? 'free' : 'p', s.start, s.end ?? s.start]), w.name)
        .toEqual(w.segments.map((s) => [s.durationS, s.kind === 'free' ? 'free' : 'p', s.start, s.end ?? s.start]));
    }
    const ss = blocksFromWorkout(BUILTIN_WORKOUTS.find((w) => w.id === 'builtin:ss-3x10')!);
    expect(ss.some((b: Block) => b.kind === 'intervals' && b.repeat === 2 && b.onS === 600)).toBe(true);
  });

  it('converts watts to % FTP when copying an .erg workout', () => {
    const w = { id: 'e', name: 'E', source: 'erg' as const, cues: [], segments: [{ durationS: 60, kind: 'steady' as const, unit: 'watts' as const, start: 150, end: 150 }] };
    expect(blocksFromWorkout(w, 300)[0]).toMatchObject({ kind: 'steady', power: 0.5 });
  });

  it('counts time in each zone, splitting ramps', () => {
    const z = zoneSeconds(compile([
      { id: '1', kind: 'steady', durationS: 60, power: 0.5 },
      { id: '2', kind: 'ramp', durationS: 100, from: 0.5, to: 0.6 },
      { id: '3', kind: 'free', durationS: 30 },
    ]));
    expect(z[0]).toBe(30);
    expect(z[1]).toBe(60 + 50);
    expect(z[2]).toBe(50);
    expect(z.reduce((a, b) => a + b, 0)).toBe(190);
  });
});

describe('builder length box', () => {
  it('reads minutes, m:ss, h:mm:ss and seconds, and rejects overflowing fields', async () => {
    const { parseDuration } = await import('../src/pages/BuilderPage');
    expect(parseDuration('10')).toBe(600);
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('1:00:00')).toBe(3600);
    expect(parseDuration('45s')).toBe(45);
    expect(parseDuration('1:75')).toBeUndefined();
    expect(parseDuration('0:00:99')).toBeUndefined();
    expect(parseDuration('0:60')).toBeUndefined();
    expect(parseDuration('')).toBeUndefined();
  });
});
