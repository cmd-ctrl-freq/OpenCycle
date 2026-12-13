/**
 * .erg (absolute watts) and .mrc (percent of FTP) course files. The data section lists
 * (minutes, value) points; power is linear between consecutive points, and two points at the
 * same time make a step.
 */
import { WorkoutParseError, type Cue, type Segment, type Workout } from './types';

function section(text: string, name: string): string[] | undefined {
  const re = new RegExp(`\\[${name}\\]([\\s\\S]*?)\\[END ${name}\\]`, 'i');
  const m = re.exec(text);
  return m ? m[1].split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : undefined;
}

export function parseErgMrc(text: string, id: string, fileName = ''): Workout {
  const header = section(text, 'COURSE HEADER');
  const data = section(text, 'COURSE DATA');
  if (!header || !data) throw new WorkoutParseError('Not an .erg/.mrc file: missing [COURSE HEADER] or [COURSE DATA].');

  const kv: Record<string, string> = {};
  let units: 'watts' | 'ftp' | undefined;
  for (const line of header) {
    const m = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
    if (m) kv[m[1].trim().toUpperCase()] = m[2].trim();
    else if (/MINUTES\s+WATTS/i.test(line)) units = 'watts';
    else if (/MINUTES\s+PERCENT/i.test(line)) units = 'ftp';
  }
  units ??= /\.mrc$/i.test(fileName) ? 'ftp' : 'watts';

  const pts: { tS: number; v: number }[] = [];
  for (const line of data) {
    if (/^(;|#|\/\/)/.test(line)) continue; // comment line, e.g. "; warmup"
    const [a, b] = line.split(/[\s,;]+/).map(Number);
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new WorkoutParseError(`Bad data line: "${line}"`);
    pts.push({ tS: Math.round(a * 60), v: units === 'ftp' ? b / 100 : b });
  }
  if (pts.length < 2) throw new WorkoutParseError('The course data needs at least two points.');

  const segments: Segment[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = b.tS - a.tS;
    if (d < 0) throw new WorkoutParseError(`Time goes backwards at ${b.tS / 60} min.`);
    if (d === 0) continue;
    segments.push({ durationS: d, kind: a.v === b.v ? 'steady' : 'ramp', unit: units, start: a.v, end: b.v });
  }
  if (!segments.length) throw new WorkoutParseError('The course data has no duration.');

  const cues: Cue[] = [];
  for (const line of section(text, 'COURSE TEXT') ?? []) {
    // "seconds<TAB>text<TAB>display seconds": the third field is only there when tabs separate them,
    // so a cue like "30 Spin up to 95" keeps its number.
    const tabs = line.split('\t').map((x) => x.trim());
    const m = tabs.length >= 2 ? (/^\d+(?:\.\d+)?$/.test(tabs[0]) ? [line, tabs[0], tabs[1]] : null) : /^(\d+(?:\.\d+)?)\s+(.+)$/.exec(line);
    if (m && m[2]) cues.push({ atS: Math.round(Number(m[1])), text: m[2] });
  }

  const base = fileName.replace(/\.[^.]+$/, '');
  return {
    id,
    name: kv['DESCRIPTION'] || kv['FILE NAME']?.replace(/\.[^.]+$/, '') || base || 'Untitled workout',
    description: kv['FTP'] && units === 'watts' ? `Written for an FTP of ${kv['FTP']} W.` : undefined,
    source: units === 'watts' ? 'erg' : 'mrc',
    segments,
    cues,
  };
}
