/** Local-first storage: imported workouts and settings live in this browser's localStorage. */
import { BUILTIN_WORKOUTS } from './builtin';
import { parseWorkoutFile } from './parse';
import type { Workout } from './types';

const WORKOUTS_KEY = 'opencycle.workouts.v1';
const SETTINGS_KEY = 'opencycle.settings.v1';

export interface Settings {
  ftpW?: number;
  /** Interval beeps; on unless turned off. */
  sounds?: boolean;
}

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

const store = (): Store | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

function readJson<T>(key: string, fallback: T, s = store()): T {
  try {
    const raw = s?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** The trainer used last, per transport (so simulator rides never replace the real trainer). */
export interface KnownTrainer { id: string; name?: string }
const trainerKey = (kind: string) => `opencycle.trainer.${kind}`;

export function loadKnownTrainer(kind: string, s = store()): KnownTrainer | undefined {
  const t = readJson<KnownTrainer | undefined>(trainerKey(kind), undefined, s);
  return t && typeof t.id === 'string' && t.id ? t : undefined;
}

export function saveKnownTrainer(kind: string, t: KnownTrainer | undefined, s = store()): void {
  if (!s) return;
  if (t) s.setItem(trainerKey(kind), JSON.stringify({ id: t.id, name: t.name }));
  else (s as Store & { removeItem?(k: string): void }).removeItem?.(trainerKey(kind));
}

export function loadSettings(s = store()): Settings {
  return readJson<Settings>(SETTINGS_KEY, {}, s);
}

export function saveSettings(v: Settings, s = store()): void {
  s?.setItem(SETTINGS_KEY, JSON.stringify(v));
}

const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x);

/** A saved entry is usable only if the pages can draw and ride it; anything else is skipped. */
function isUsableWorkout(x: unknown): x is Workout {
  if (!x || typeof x !== 'object') return false;
  const w = x as Partial<Workout>;
  if (typeof w.id !== 'string' || typeof w.name !== 'string' || !Array.isArray(w.segments) || !w.segments.length) return false;
  if (w.cues !== undefined && !Array.isArray(w.cues)) return false;
  return w.segments.every((seg) => {
    if (!seg || typeof seg !== 'object' || !isNum(seg.durationS) || seg.durationS < 0) return false;
    if (seg.kind === 'free') return true;
    if (seg.unit !== 'ftp' && seg.unit !== 'watts') return false;
    return (seg.kind === 'steady' || seg.kind === 'ramp') && isNum(seg.start) && isNum(seg.end);
  });
}

export function importedWorkouts(s = store()): Workout[] {
  const list = readJson<unknown>(WORKOUTS_KEY, [], s);
  return Array.isArray(list) ? list.filter(isUsableWorkout).map((w) => ({ ...w, cues: w.cues ?? [] })) : [];
}

export function allWorkouts(s = store()): Workout[] {
  return [...BUILTIN_WORKOUTS, ...importedWorkouts(s)];
}

export function findWorkout(id: string, s = store()): Workout | undefined {
  return allWorkouts(s).find((w) => w.id === id);
}

export const newWorkoutId = () => `user:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;

/** Adds a workout to this browser's library, or replaces the one with the same id. */
export function saveWorkout(w: Workout, s = store()): void {
  const list = importedWorkouts(s);
  const i = list.findIndex((x) => x.id === w.id);
  if (i >= 0) list[i] = w;
  else list.push(w);
  s?.setItem(WORKOUTS_KEY, JSON.stringify(list));
}

/** Parses and stores a workout file. Throws WorkoutParseError with a readable message. */
export function importWorkout(fileName: string, text: string, s = store()): Workout {
  const id = newWorkoutId();
  const w = parseWorkoutFile(fileName, text, id);
  s?.setItem(WORKOUTS_KEY, JSON.stringify([...importedWorkouts(s), w]));
  return w;
}

export function deleteWorkout(id: string, s = store()): void {
  s?.setItem(WORKOUTS_KEY, JSON.stringify(importedWorkouts(s).filter((w) => w.id !== id)));
}
