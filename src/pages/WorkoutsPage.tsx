import { useState } from 'preact/hooks';
import { allWorkouts, deleteWorkout, importWorkout, loadSettings, saveSettings } from '../workout/library';
import { formatClock, totalDurationS } from '../workout/timeline';
import { WorkoutChart } from '../ui/WorkoutChart';
import { CATEGORY_LABEL } from '../workout/builtin';
import type { Workout, WorkoutCategory } from '../workout/types';
import { LENGTH_FILTERS, matchesLength, type LengthFilter } from '../workout/lengthFilter';

const SOURCE: Record<string, string> = { builtin: 'built-in', zwo: '.zwo', erg: '.erg', mrc: '.mrc', custom: 'yours' };

type Filter = 'all' | 'yours' | WorkoutCategory;
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ...(Object.entries(CATEGORY_LABEL) as [WorkoutCategory, string][]),
  ['yours', 'Yours'],
];
const DIFFICULTY = ['', 'easy', 'moderate', 'hard', 'very hard', 'near-maximal'];

function matches(w: Workout, f: Filter): boolean {
  if (f === 'all') return true;
  if (f === 'yours') return w.source !== 'builtin';
  return w.info?.category === f;
}

export function WorkoutsPage() {
  const [ftp, setFtp] = useState<number | undefined>(loadSettings().ftpW);
  const [list, setList] = useState(allWorkouts());
  const [filter, setFilter] = useState<Filter>('all');
  const [length, setLength] = useState<LengthFilter>('any');
  const shown = list.filter((w) => matches(w, filter) && matchesLength(w, length));
  const [messages, setMessages] = useState<{ ok: boolean; text: string }[]>([]);

  const [ftpError, setFtpError] = useState<string>();
  const [ftpBoxKey, setFtpBoxKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState<string>();

  function changeFtp(v: string) {
    if (v.trim() === '') {
      // Clearing the box on purpose clears the FTP.
      setFtpError(undefined);
      setFtp(undefined);
      saveSettings({ ...loadSettings(), ftpW: undefined });
      return;
    }
    const n = Math.round(Number(v));
    if (!(n >= 50 && n <= 600)) {
      // A typo must not erase the saved FTP: keep it and put it back in the box.
      setFtpError(`FTP must be between 50 and 600 W.${ftp ? ` Kept ${ftp} W.` : ''}`);
      setFtpBoxKey((k) => k + 1);
      return;
    }
    setFtpError(undefined);
    setFtp(n);
    saveSettings({ ...loadSettings(), ftpW: n });
  }

  function remove(id: string) {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      setTimeout(() => setConfirmDelete((c) => (c === id ? undefined : c)), 3000);
      return;
    }
    setConfirmDelete(undefined);
    deleteWorkout(id);
    setList(allWorkouts());
  }

  async function onFiles(files: FileList | null) {
    const out: { ok: boolean; text: string }[] = [];
    for (const f of Array.from(files ?? [])) {
      try {
        const w = importWorkout(f.name, await f.text());
        out.push({ ok: true, text: `Imported "${w.name}" from ${f.name}.` });
      } catch (e) {
        out.push({ ok: false, text: `${f.name}: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
    setMessages(out);
    setList(allWorkouts());
  }

  return (
    <>
      <div class="panel">
        <h2>Your FTP</h2>
        <div class="form">
          <label>
            FTP in watts (used to turn % targets into watts)
            <input key={ftpBoxKey} type="number" min={50} max={600} step={1} value={ftp ?? ''} placeholder="e.g. 200" data-testid="ftp"
              onChange={(e) => changeFtp((e.target as HTMLInputElement).value)} />
          </label>
        </div>
        {ftpError && <p class="bad" data-testid="ftp-error">{ftpError}</p>}
        {!ftp && <p class="warn">Set your FTP to ride workouts written in % of FTP (.zwo, .mrc and the built-ins). If you don't know it, a cautious guess is fine: you can adjust intensity during the ride.</p>}
      </div>

      <div class="panel">
        <h2>Make your own</h2>
        <p class="muted">Draw a workout block by block, or copy any workout below and change it.</p>
        <a class="button primary" href="#/build/new" data-testid="create-workout">Create a workout</a>
      </div>

      <div class="panel">
        <h2>Import workouts</h2>
        <p class="muted">.zwo (Zwift), .erg (watts) and .mrc (% of FTP). Files stay in this browser.</p>
        <input type="file" accept=".zwo,.erg,.mrc" multiple data-testid="import" onChange={(e) => onFiles((e.target as HTMLInputElement).files)} />
        {messages.map((m, i) => <p key={i} class={m.ok ? 'good' : 'bad'}>{m.text}</p>)}
      </div>

      <div class="row filters" role="group" aria-label="Filter by type">
        {FILTERS.map(([f, label]) => (
          <button key={f} class={filter === f ? 'primary' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>{label}</button>
        ))}
      </div>

      <div class="row filters" role="group" aria-label="Filter by length">
        {LENGTH_FILTERS.map(([f, label]) => (
          <button key={f} class={length === f ? 'primary' : ''} aria-pressed={length === f} onClick={() => setLength(f)}>{label}</button>
        ))}
      </div>
      {shown.length === 0 && <p class="muted" data-testid="no-workouts">No workouts match these filters.</p>}

      {shown.map((w) => (
        <div class="panel workout" key={w.id} data-testid="workout-card">
          <div class="row spread">
            <h2>{w.name}</h2>
            <span class="muted">{formatClock(totalDurationS(w))} · {SOURCE[w.source]}</span>
          </div>
          {w.info && (
            <p class="muted" data-testid="workout-meta">
              {CATEGORY_LABEL[w.info.category]} · <span class="dots" aria-label={`Difficulty ${w.info.difficulty} of 5`}>{'●'.repeat(w.info.difficulty)}{'○'.repeat(5 - w.info.difficulty)}</span> {DIFFICULTY[w.info.difficulty]}
            </p>
          )}
          {w.description && <p>{w.description}</p>}
          {w.info?.note && <p class="muted">{w.info.note}</p>}
          {w.info && <p class="muted small">Based on: {w.info.basis}</p>}
          <WorkoutChart workout={w} ftpW={ftp ?? 200} height={70} />
          <div class="row">
            <a class="button primary" href={`#/ride/${encodeURIComponent(w.id)}`}>Ride</a>
            {w.source === 'custom'
              ? <a class="button" href={`#/build/edit/${encodeURIComponent(w.id)}`}>Edit</a>
              : <a class="button" href={`#/build/copy/${encodeURIComponent(w.id)}`}>Copy &amp; edit</a>}
            {w.source !== 'builtin' && (
              <button onClick={() => remove(w.id)}>{confirmDelete === w.id ? 'Tap again to delete' : 'Delete'}</button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
