/**
 * Workout model. Every format is converted to a flat list of segments; repeats are expanded.
 * Power is either a fraction of FTP (.zwo, .mrc) or absolute watts (.erg).
 */
import type { BuilderDoc } from './builder';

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

export type WorkoutCategory = 'recovery' | 'endurance' | 'tempo' | 'sweetspot' | 'threshold' | 'vo2max' | 'anaerobic';

/** Library information for built-in workouts. */
export interface WorkoutInfo {
  category: WorkoutCategory;
  /** 1 = easy, 5 = near-maximal. */
  difficulty: 1 | 2 | 3 | 4 | 5;
  /** Where the structure comes from: the study, book or convention behind it. */
  basis: string;
  /** Progression or riding tips. */
  note?: string;
}

export interface Workout {
  id: string;
  name: string;
  description?: string;
  author?: string;
  source: 'zwo' | 'erg' | 'mrc' | 'builtin' | 'custom';
  segments: Segment[];
  cues: Cue[];
  info?: WorkoutInfo;
  /** Workouts made in the builder keep their blocks so they can be edited again. */
  builder?: BuilderDoc;
}

export class WorkoutParseError extends Error {}
