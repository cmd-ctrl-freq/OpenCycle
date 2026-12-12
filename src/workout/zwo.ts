/**
 * Zwift .zwo workouts, per the community reference (h4l/zwift-workout-file-reference).
 * Power attributes are fractions of FTP. Ramps go from PowerLow (start) to PowerHigh (end),
 * which is why cooldowns are usually written with PowerLow > PowerHigh.
 */
import { attr, child, parseXml, type XmlNode } from './xml';
import { WorkoutParseError, type Cue, type Segment, type Workout } from './types';

const num = (n: XmlNode, ...names: string[]): number | undefined => {
  for (const k of names) {
    const v = attr(n, k);
    if (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return undefined;
};

/** Some exporters write percentages (e.g. 75) instead of fractions (0.75). */
const frac = (x: number | undefined) => (x === undefined ? undefined : x > 5 ? x / 100 : x);

export function parseZwo(text: string, id: string): Workout {
  let doc;
  try {
    doc = parseXml(text);
  } catch {
    throw new WorkoutParseError('Not a valid .zwo file (could not read the XML).');
  }
  const file = child(doc, 'workout_file');
  const body = file && child(file, 'workout');
  if (!file || !body) throw new WorkoutParseError('Not a .zwo workout: no <workout_file><workout> section.');
  const sport = child(file, 'sportType')?.text.trim().toLowerCase();
  if (sport && sport !== 'bike') throw new WorkoutParseError(`This is a ${sport} workout, not a bike workout.`);

  const segments: Segment[] = [];
  const cues: Cue[] = [];
  let t = 0;

  const addCues = (el: XmlNode, startS: number) => {
    for (const c of el.children) {
      if (c.name.toLowerCase() !== 'textevent') continue;
      const off = num(c, 'timeoffset') ?? 0;
      const msg = attr(c, 'message')?.trim();
      if (msg) cues.push({ atS: startS + off, text: msg });
    }
  };
  const push = (s: Segment) => {
    if (s.durationS > 0) {
      segments.push(s);
      t += s.durationS;
    }
  };

  for (const el of body.children) {
    const kind = el.name.toLowerCase();
    const dur = num(el, 'Duration') ?? 0;
    const cadence = num(el, 'Cadence');
    const startS = t;
    switch (kind) {
      case 'steadystate':
      case 'solidstate': {
        let p = frac(num(el, 'Power'));
        if (p === undefined) {
          const lo = frac(num(el, 'PowerLow'));
          const hi = frac(num(el, 'PowerHigh'));
          p = lo !== undefined && hi !== undefined ? (lo + hi) / 2 : lo ?? hi;
        }
        if (p === undefined) throw new WorkoutParseError(`<${el.name}> without a power value.`);
        push({ durationS: dur, kind: 'steady', unit: 'ftp', start: p, end: p, cadence });
        break;
      }
      case 'warmup':
      case 'cooldown':
      case 'ramp': {
        const lo = frac(num(el, 'PowerLow', 'Power'));
        const hi = frac(num(el, 'PowerHigh', 'Power'));
        if (lo === undefined || hi === undefined) throw new WorkoutParseError(`<${el.name}> without PowerLow/PowerHigh.`);
        const label = kind === 'warmup' ? 'Warm-up' : kind === 'cooldown' ? 'Cool-down' : undefined;
        push({ durationS: dur, kind: lo === hi ? 'steady' : 'ramp', unit: 'ftp', start: lo, end: hi, label, cadence });
        break;
      }
      case 'intervalst': {
        const n = Math.max(1, Math.round(num(el, 'Repeat') ?? 1));
        const onD = num(el, 'OnDuration') ?? 0;
        const offD = num(el, 'OffDuration') ?? 0;
        const onP = frac(num(el, 'OnPower', 'PowerOnHigh', 'PowerOnLow'));
        const offP = frac(num(el, 'OffPower', 'PowerOffLow', 'PowerOffHigh'));
        if (onP === undefined || offP === undefined) throw new WorkoutParseError('<IntervalsT> without OnPower/OffPower.');
        for (let i = 1; i <= n; i++) {
          push({ durationS: onD, kind: 'steady', unit: 'ftp', start: onP, end: onP, label: `Interval ${i}/${n}`, cadence: num(el, 'Cadence') });
          push({ durationS: offD, kind: 'steady', unit: 'ftp', start: offP, end: offP, label: `Recovery ${i}/${n}`, cadence: num(el, 'CadenceResting') });
        }
        break;
      }
      case 'freeride':
      case 'maxeffort':
        push({ durationS: dur, kind: 'free', unit: 'ftp', label: kind === 'maxeffort' ? 'Max effort (free)' : 'Free ride', cadence });
        break;
      default:
        // textevent at top level, or an element type we don't know: skip rather than fail
        continue;
    }
    addCues(el, startS);
  }
  if (!segments.length) throw new WorkoutParseError('The workout has no segments OpenCycle can ride.');
  return {
    id,
    name: child(file, 'name')?.text.trim() || 'Untitled workout',
    description: child(file, 'description')?.text.trim() || undefined,
    author: child(file, 'author')?.text.trim() || undefined,
    source: 'zwo',
    segments,
    cues: cues.sort((a, b) => a.atS - b.atS),
  };
}
