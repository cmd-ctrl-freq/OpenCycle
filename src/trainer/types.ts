export type ControlPath = 'ftms' | 'wahoo' | 'cycleOps';

/** Order in which control paths are preferred. FTMS answered cleanly on the H3 (fw 31.059). */
export const CONTROL_PATHS: ControlPath[] = ['ftms', 'wahoo', 'cycleOps'];

export const PATH_NAME: Record<ControlPath, string> = { ftms: 'FTMS', wahoo: 'Wahoo legacy', cycleOps: 'CycleOps' };

/** One merged telemetry reading. Fields are absent when the trainer has not reported them recently. */
export interface Reading {
  /** performance.now() when the reading was produced. */
  t: number;
  powerW?: number;
  cadenceRpm?: number;
  speedKmh?: number;
}

export interface CommandResult {
  ok: boolean;
  detail: string;
  /** The trainer answered and said no (e.g. FTMS invalid parameter): retrying the same command won't help. */
  refused?: boolean;
}
