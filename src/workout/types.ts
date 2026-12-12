/**
 * Workout model. Every format is converted to a flat list of segments; repeats are expanded.
 * Power is either a fraction of FTP (.zwo, .mrc) or absolute watts (.erg).
 */
export type PowerUnit = 'ftp' | 'watts';

export interface Segment {
  durationS: number;
  /** 'free' = no ERG target (brake released), e.g. FreeRide / MaxEffort. */
  kind: 'steady' | 'ramp' | 'free';
  unit: PowerUnit;
  /** Power at the start and the end of the segment (equal for steady). Absent for free. */
  start?: number;
  end?: number;
  label?: string;
  /** Suggested cadence, if the file gives one. */
  cadence?: number;
}

export interface Cue {
  atS: number;
  text: string;
}

export interface Workout {
  id: string;
  name: string;
  description?: string;
  author?: string;
  source: 'zwo' | 'erg' | 'mrc' | 'builtin';
  segments: Segment[];
  cues: Cue[];
}

export class WorkoutParseError extends Error {}
