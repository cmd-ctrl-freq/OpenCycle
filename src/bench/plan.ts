/**
 * Tier 2 bench test plan. Deliberately easy: targets alternate between two Zone 1-2 levels
 * with no ramps, are capped at min(70% FTP, 200 W), and each control path gets its own short
 * mini-session with a rider-controlled break in between.
 */
import { PATH_NAME, type ControlPath } from '../trainer/types';

export type StepKind = 'free' | 'erg' | 'release' | 'break';

export interface BenchStep {
  kind: StepKind;
  path?: ControlPath;
  durationMs: number;
  targetW?: number;
  label: string;
  hint: string;
}

export interface BenchConfig {
  /** A wattage the rider calls easy. */
  easyW: number;
  ftpW?: number;
  paths: ControlPath[];
  /** Shortens every step (simulator demos and end-to-end tests only). */
  scale?: number;
}

export const ABS_CAP_W = 200;
export const MIN_TARGET_W = 50;

export function capW(ftpW?: number): number {
  return Math.round(Math.min(ABS_CAP_W, ftpW && ftpW > 0 ? ftpW * 0.7 : ABS_CAP_W));
}

export function targets(cfg: Pick<BenchConfig, 'easyW' | 'ftpW'>): { low: number; high: number } {
  const high = Math.max(MIN_TARGET_W + 20, Math.min(Math.round(cfg.easyW), capW(cfg.ftpW)));
  const low = Math.max(MIN_TARGET_W, Math.round((high * 0.7) / 5) * 5);
  return { low, high };
}

export function buildPlan(cfg: BenchConfig): BenchStep[] {
  const s = cfg.scale ?? 1;
  const { low, high } = targets(cfg);
  const steps: BenchStep[] = [];
  cfg.paths.forEach((path, i) => {
    const name = PATH_NAME[path];
    if (i > 0) {
      steps.push({
        kind: 'break', path, durationMs: 0, label: 'Break',
        hint: `Rest as long as you like. Next: a shorter check of ${name} control. Press Continue when ready, or Finish to stop here.`,
      });
    }
    steps.push({
      kind: 'free', path, durationMs: (i === 0 ? 30_000 : 15_000) * s, label: 'Free spin',
      hint: 'Pedal easily at your normal cadence. No resistance is set; this checks that power and cadence come through.',
    });
    const n = i === 0 ? 5 : 4;
    for (let k = 0; k < n; k++) {
      const targetW = k % 2 === 0 ? low : high;
      steps.push({
        kind: 'erg', path, targetW, durationMs: 40_000 * s, label: `${name} ERG ${targetW} W`,
        hint: 'Keep your cadence steady. The trainer should change resistance by itself; do not chase the number.',
      });
    }
    steps.push({
      kind: 'release', path, durationMs: 20_000 * s, label: 'Brake released',
      hint: 'Resistance is released. Keep spinning gently.',
    });
  });
  return steps;
}

export function planDurationMs(steps: BenchStep[]): number {
  return steps.reduce((a, s) => a + s.durationMs, 0);
}
