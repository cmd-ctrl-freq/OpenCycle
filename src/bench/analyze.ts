/** Judges, from measured power alone, whether the trainer followed each ERG target change. */
import type { ControlPath } from '../trainer/types';

export interface Sample {
  /** ms since the step started */
  t: number;
  powerW?: number;
  cadenceRpm?: number;
}

/** 'no-change': power was already at the new target, so the step says nothing about control. */
export type TransitionVerdict = 'follows' | 'slow' | 'ignored' | 'no-change' | 'no-data';

export interface Transition {
  path: ControlPath;
  /** Previous target. */
  fromW: number;
  toW: number;
  /** Mean measured power at the end of the previous step: where the change really started. */
  baselineW?: number;
  /** Time until power stayed within tolerance for SETTLE_HOLD_MS. */
  settleMs?: number;
  /** Mean power over the last TAIL_MS of the step. */
  steadyW?: number;
  /** steadyW - toW */
  errorW?: number;
  /** Fraction of the requested change achieved: 1 = all of it, 0 = none. */
  moved?: number;
  avgCadence?: number;
  verdict: TransitionVerdict;
  /** "Too hard" was pressed during the step, so it is left out of the verdict. */
  adjusted?: boolean;
}

export const SETTLE_HOLD_MS = 3000;
export const TAIL_MS = 15_000;
export const FOLLOWS_WITHIN_MS = 15_000;

export const tolerance = (toW: number) => Math.max(10, 0.1 * toW);

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
const r1 = (x: number | undefined) => (x === undefined ? undefined : Math.round(x * 10) / 10);

export function analyzeTransition(
  path: ControlPath, fromW: number, toW: number, samples: Sample[], stepMs: number, baselineW?: number,
): Transition {
  const pts = samples.filter((s): s is Sample & { powerW: number } => s.powerW !== undefined);
  const base: Transition = { path, fromW, toW, baselineW: r1(baselineW), verdict: 'no-data' };
  if (pts.length < 5) return base;
  const tol = tolerance(toW);
  const start = baselineW ?? fromW;
  if (Math.abs(toW - start) < tol) return { ...base, verdict: 'no-change' };

  let settleMs: number | undefined;
  for (let i = 0; i < pts.length; i++) {
    const end = pts[i].t + SETTLE_HOLD_MS;
    const win = pts.filter((p) => p.t >= pts[i].t && p.t <= end);
    const covered = pts[pts.length - 1].t >= end;
    if (covered && win.length >= 2 && win.every((p) => Math.abs(p.powerW - toW) <= tol)) {
      settleMs = pts[i].t;
      break;
    }
  }

  const tail = pts.filter((p) => p.t >= stepMs - TAIL_MS).map((p) => p.powerW);
  const steadyW = mean(tail);
  const moved = steadyW !== undefined ? (steadyW - start) / (toW - start) : undefined;
  const cad = mean(samples.map((s) => s.cadenceRpm).filter((c): c is number => c !== undefined));
  const steadyOk = steadyW !== undefined && Math.abs(steadyW - toW) <= tol * 1.5;
  const verdict: TransitionVerdict =
    settleMs !== undefined && settleMs <= FOLLOWS_WITHIN_MS && steadyOk ? 'follows' : (moved ?? 0) >= 0.6 ? 'slow' : 'ignored';
  return {
    ...base,
    settleMs: settleMs === undefined ? undefined : Math.round(settleMs),
    steadyW: r1(steadyW),
    errorW: steadyW === undefined ? undefined : r1(steadyW - toW),
    moved: moved === undefined ? undefined : Math.round(moved * 100) / 100,
    avgCadence: r1(cad),
    verdict,
  };
}

export type PathVerdict = 'works' | 'slow' | 'ignored' | 'inconclusive' | 'unavailable';

export interface PathResult {
  path: ControlPath;
  verdict: PathVerdict;
  text: string;
  medianSettleMs?: number;
}

export function judgePath(path: ControlPath, ts: Transition[]): PathResult {
  const valid = ts.filter((t) => t.path === path && !t.adjusted && t.verdict !== 'no-data' && t.verdict !== 'no-change');
  if (valid.length < 2) return { path, verdict: 'inconclusive', text: 'Not enough clean target changes to judge.' };
  const follows = valid.filter((t) => t.verdict === 'follows').length;
  const slow = valid.filter((t) => t.verdict === 'slow').length;
  const settles = valid.map((t) => t.settleMs).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  const medianSettleMs = settles.length ? settles[Math.floor(settles.length / 2)] : undefined;
  const of = `${follows} of ${valid.length} target changes`;
  // One miss is forgiven, but never on a run of two: 1 of 2 is a coin toss, not proof.
  if (follows >= Math.max(2, valid.length - 1))
    return { path, verdict: 'works', medianSettleMs, text: `ERG works: power followed ${of}${medianSettleMs !== undefined ? `, settling in about ${Math.round(medianSettleMs / 1000)} s` : ''}.` };
  if (follows + slow >= Math.ceil(valid.length / 2))
    return { path, verdict: 'slow', medianSettleMs, text: `ERG responds but slowly or inaccurately (followed ${of}).` };
  return { path, verdict: 'ignored', medianSettleMs, text: `ERG targets were ignored: power did not follow (${of}).` };
}
