/** Pure timeline maths: where in the workout we are and what the ERG target is. */
import type { Segment, Workout } from './types';

export const totalDurationS = (w: Workout) => w.segments.reduce((a, s) => a + s.durationS, 0);

export interface Position {
  index: number;
  segment: Segment;
  /** seconds into the segment */
  offsetS: number;
  /** seconds left in the segment */
  remainingS: number;
}

/** Segment at `tS` seconds into the workout, or undefined once it is over. */
export function positionAt(w: Workout, tS: number): Position | undefined {
  let start = 0;
  for (let i = 0; i < w.segments.length; i++) {
    const s = w.segments[i];
    if (tS < start + s.durationS) return { index: i, segment: s, offsetS: tS - start, remainingS: start + s.durationS - tS };
    start += s.durationS;
  }
  return undefined;
}

export function segmentStartS(w: Workout, index: number): number {
  return w.segments.slice(0, index).reduce((a, s) => a + s.durationS, 0);
}

/** Power of a segment at `offsetS`, in watts. Undefined for free segments. */
export function segmentWatts(s: Segment, offsetS: number, ftpW: number): number | undefined {
  if (s.kind === 'free' || s.start === undefined) return undefined;
  const end = s.end ?? s.start;
  const f = s.durationS > 0 ? Math.min(1, Math.max(0, offsetS / s.durationS)) : 0;
  const v = s.start + (end - s.start) * f;
  return s.unit === 'ftp' ? v * ftpW : v;
}

/** ERG target in watts at `tS`, before any intensity adjustment. */
export function targetAt(w: Workout, tS: number, ftpW: number): number | undefined {
  const p = positionAt(w, tS);
  return p ? segmentWatts(p.segment, p.offsetS, ftpW) : undefined;
}

/** Zone 1-6 (Coggan-style) of a fraction of FTP, for colouring. */
export function zoneOf(fracFtp: number): number {
  if (fracFtp < 0.55) return 1;
  if (fracFtp < 0.76) return 2;
  if (fracFtp < 0.91) return 3;
  if (fracFtp < 1.06) return 4;
  if (fracFtp < 1.21) return 5;
  return 6;
}

/** One-line description; `intensity` scales watts the way the player does (both % FTP and absolute watts). */
export function describeSegment(s: Segment, ftpW: number, intensity = 1): string {
  const name = s.label ? `${s.label}: ` : '';
  if (s.kind === 'free') return `${name}free ride`;
  const w = (v: number) => Math.round((s.unit === 'ftp' ? v * ftpW : v) * intensity);
  const d = Math.round(s.durationS); // .zwo durations can be decimal
  const len = d >= 60 ? `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}` : `${d}s`;
  return s.kind === 'ramp' ? `${name}${len} ${w(s.start!)}→${w(s.end!)} W` : `${name}${len} @ ${w(s.start!)} W`;
}

export function formatClock(totalS: number): string {
  const s = Math.max(0, Math.round(totalS));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
