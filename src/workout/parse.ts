import { parseErgMrc } from './ergMrc';
import { WorkoutParseError, type Workout } from './types';
import { parseZwo } from './zwo';

/** Parses a workout file, choosing the format from the name or, failing that, the content. */
export function parseWorkoutFile(fileName: string, text: string, id: string): Workout {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1].toLowerCase();
  if (ext === 'zwo' || (!ext && /<workout_file/i.test(text))) return parseZwo(text, id);
  if (ext === 'erg' || ext === 'mrc' || (!ext && /\[COURSE HEADER\]/i.test(text))) return parseErgMrc(text, id, fileName);
  throw new WorkoutParseError(`Unsupported file "${fileName}". OpenCycle reads .zwo, .erg and .mrc workouts.`);
}
