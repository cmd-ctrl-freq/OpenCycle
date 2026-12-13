/**
 * Workout builder model. A builder document is a list of editable blocks; an interval set stays one block
 * ("5 × 3 min on / 2 min off") until it is compiled into the flat segment list the player rides.
 * Power is always a fraction of FTP in the builder.
 */
import { zoneOf } from './timeline';
import type { Segment, Workout } from './types';

export type Block =
  | { id: string; kind: 'steady'; durationS: number; power: number }
  | { id: string; kind: 'ramp'; durationS: number; from: number; to: number }
  | { id: string; kind: 'free'; durationS: number }
  | { id: string; kind: 'intervals'; repeat: number; onS: number; onPower: number; offS: number; offPower: number };

export type BlockKind = Block['kind'];

export interface BuilderDoc {
  name: string;
  description?: string;
  blocks: Block[];
}

export const LIMITS = {
  minS: 10,
  maxS: 4 * 3600,
  minPower: 0.3,
  maxPower: 2.0,
  maxRepeat: 50,
};

let seq = 0;
export const newId = () => `b${Date.now().toString(36)}${(seq++).toString(36)}`;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampS = (s: number) => Math.round(clamp(Number.isFinite(s) ? s : LIMITS.minS, LIMITS.minS, LIMITS.maxS));
export const clampPower = (p: number) => Math.round(clamp(Number.isFinite(p) ? p : 0.5, LIMITS.minPower, LIMITS.maxPower) * 100) / 100;
export const clampRepeat = (n: number) => Math.round(clamp(Number.isFinite(n) ? n : 1, 1, LIMITS.maxRepeat));

/** Keeps every number of a block inside the limits. */
export function normalize(b: Block): Block {
  switch (b.kind) {
    case 'steady': return { ...b, durationS: clampS(b.durationS), power: clampPower(b.power) };
    case 'ramp': return { ...b, durationS: clampS(b.durationS), from: clampPower(b.from), to: clampPower(b.to) };
    case 'free': return { ...b, durationS: clampS(b.durationS) };
    case 'intervals': return {
      ...b, repeat: clampRepeat(b.repeat), onS: clampS(b.onS), offS: clampS(b.offS),
      onPower: clampPower(b.onPower), offPower: clampPower(b.offPower),
    };
  }
}

/** Sensible starting blocks for the palette. */
export function newBlock(kind: BlockKind): Block {
  const id = newId();
  switch (kind) {
    case 'steady': return { id, kind, durationS: 600, power: 0.65 };
    case 'ramp': return { id, kind, durationS: 600, from: 0.45, to: 0.7 };
    case 'free': return { id, kind, durationS: 300 };
    case 'intervals': return { id, kind, repeat: 5, onS: 180, onPower: 1.05, offS: 120, offPower: 0.5 };
  }
}

export function blockDurationS(b: Block): number {
  return b.kind === 'intervals' ? b.repeat * (b.onS + b.offS) : b.durationS;
}

export const docDurationS = (d: BuilderDoc) => d.blocks.reduce((a, b) => a + blockDurationS(b), 0);

/** Flat segments for the player, chart and export. */
export function compile(blocks: Block[]): Segment[] {
  const out: Segment[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case 'steady': out.push({ durationS: b.durationS, kind: 'steady', unit: 'ftp', start: b.power, end: b.power }); break;
      case 'ramp': out.push({ durationS: b.durationS, kind: 'ramp', unit: 'ftp', start: b.from, end: b.to }); break;
      case 'free': out.push({ durationS: b.durationS, kind: 'free', unit: 'ftp', label: 'Free ride' }); break;
      case 'intervals':
        for (let i = 1; i <= b.repeat; i++) {
          out.push({ durationS: b.onS, kind: 'steady', unit: 'ftp', start: b.onPower, end: b.onPower, label: `Interval ${i}/${b.repeat}` });
          out.push({ durationS: b.offS, kind: 'steady', unit: 'ftp', start: b.offPower, end: b.offPower, label: `Recovery ${i}/${b.repeat}` });
        }
    }
  }
  return out;
}

export function toWorkout(doc: BuilderDoc, id: string): Workout {
  return {
    id,
    name: doc.name.trim() || 'Untitled workout',
    description: doc.description?.trim() || undefined,
    source: 'custom',
    segments: compile(doc.blocks),
    cues: [],
    builder: doc,
  };
}

/**
 * Turns any workout into builder blocks, for "copy and edit". Watts are converted to % FTP with `ftpW`.
 * Two or more identical on/off pairs in a row become one interval set.
 */
export function blocksFromWorkout(w: Workout, ftpW = 200): Block[] {
  if (w.builder) return w.builder.blocks.map((b) => ({ ...b, id: newId() }));
  const frac = (s: Segment, v: number | undefined) => clampPower((v ?? 0.5) / (s.unit === 'watts' ? ftpW : 1));
  const flat: Block[] = w.segments.map((s) => {
    if (s.kind === 'free' || s.start === undefined) return { id: newId(), kind: 'free', durationS: clampS(s.durationS) };
    const a = frac(s, s.start);
    const b = frac(s, s.end ?? s.start);
    return a === b && s.kind !== 'ramp'
      ? { id: newId(), kind: 'steady', durationS: clampS(s.durationS), power: a }
      : { id: newId(), kind: 'ramp', durationS: clampS(s.durationS), from: a, to: b };
  });
  return foldIntervals(flat);
}

const isSteady = (b: Block | undefined): b is Extract<Block, { kind: 'steady' }> => b?.kind === 'steady';

function foldIntervals(blocks: Block[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < blocks.length) {
    const on = blocks[i];
    const off = blocks[i + 1];
    if (isSteady(on) && isSteady(off) && on.power !== off.power) {
      let n = 1;
      while (true) {
        const a = blocks[i + 2 * n];
        const b = blocks[i + 2 * n + 1];
        if (isSteady(a) && isSteady(b) && a.durationS === on.durationS && a.power === on.power && b.durationS === off.durationS && b.power === off.power) n++;
        else break;
      }
      if (n >= 2) {
        out.push({ id: newId(), kind: 'intervals', repeat: n, onS: on.durationS, onPower: on.power, offS: off.durationS, offPower: off.power });
        i += 2 * n;
        continue;
      }
    }
    out.push(on);
    i++;
  }
  return out;
}

/** Seconds spent in each zone 1-6 (index 1-6), free riding in index 0. Ramps are split second by second. */
export function zoneSeconds(segments: Segment[]): number[] {
  const z = [0, 0, 0, 0, 0, 0, 0];
  for (const s of segments) {
    if (s.kind === 'free' || s.start === undefined) { z[0] += s.durationS; continue; }
    const end = s.end ?? s.start;
    if (s.start === end) { z[zoneOf(s.start)] += s.durationS; continue; }
    for (let t = 0; t < s.durationS; t++) z[zoneOf(s.start + (end - s.start) * ((t + 0.5) / s.durationS))]++;
  }
  return z;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const p2 = (v: number) => String(Math.round(v * 1000) / 1000);

/** A .zwo file that our own reader and other apps can open. */
export function toZwo(doc: BuilderDoc): string {
  const rows = doc.blocks.map((b) => {
    switch (b.kind) {
      case 'steady': return `    <SteadyState Duration="${b.durationS}" Power="${p2(b.power)}"/>`;
      case 'ramp': return `    <Ramp Duration="${b.durationS}" PowerLow="${p2(b.from)}" PowerHigh="${p2(b.to)}"/>`;
      case 'free': return `    <FreeRide Duration="${b.durationS}"/>`;
      case 'intervals': return `    <IntervalsT Repeat="${b.repeat}" OnDuration="${b.onS}" OffDuration="${b.offS}" OnPower="${p2(b.onPower)}" OffPower="${p2(b.offPower)}"/>`;
    }
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<workout_file>',
    '  <author>OpenCycle workout builder</author>',
    `  <name>${esc(doc.name.trim() || 'Untitled workout')}</name>`,
    `  <description>${esc(doc.description?.trim() ?? '')}</description>`,
    '  <sportType>bike</sportType>',
    '  <workout>',
    ...rows,
    '  </workout>',
    '</workout_file>',
    '',
  ].join('\n');
}
