import { useState } from 'preact/hooks';
import { allWorkouts, deleteWorkout, importWorkout, loadSettings, saveSettings } from '../workout/library';
import { formatClock, totalDurationS } from '../workout/timeline';
import { WorkoutChart } from '../ui/WorkoutChart';

const SOURCE: Record<string, string> = { builtin: 'built-in', zwo: '.zwo', erg: '.erg', mrc: '.mrc' };

export function WorkoutsPage() {
  const [ftp, setFtp] = useState<number | undefined>(loadSettings().ftpW);
  const [list, setList] = useState(allWorkouts());
  const [messages, setMessages] = useState<{ ok: boolean; text: string }[]>([]);

  function changeFtp(v: string) {
    const n = Math.round(Number(v));
    const next = n >= 50 && n <= 600 ? n : undefined;
    setFtp(next);
    saveSettings({ ...loadSettings(), ftpW: next });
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
            <input type="number" min={50} max={600} step={1} value={ftp ?? ''} placeholder="e.g. 200" data-testid="ftp"
              onChange={(e) => changeFtp((e.target as HTMLInputElement).value)} />
          </label>
        </div>
        {!ftp && <p class="warn">Set your FTP to ride workouts written in % of FTP (.zwo, .mrc and the built-ins). If you don't know it, a cautious guess is fine: you can adjust intensity during the ride.</p>}
      </div>

      <div class="panel">
        <h2>Import workouts</h2>
        <p class="muted">.zwo (Zwift), .erg (watts) and .mrc (% of FTP). Files stay in this browser.</p>
        <input type="file" accept=".zwo,.erg,.mrc" multiple data-testid="import" onChange={(e) => onFiles((e.target as HTMLInputElement).files)} />
        {messages.map((m, i) => <p key={i} class={m.ok ? 'good' : 'bad'}>{m.text}</p>)}
      </div>

      {list.map((w) => (
        <div class="panel workout" key={w.id} data-testid="workout-card">
          <div class="row spread">
            <h2>{w.name}</h2>
            <span class="muted">{formatClock(totalDurationS(w))} · {SOURCE[w.source]}</span>
          </div>
          {w.description && <p class="muted">{w.description}</p>}
          <WorkoutChart workout={w} ftpW={ftp ?? 200} height={70} />
          <div class="row">
            <a class="button primary" href={`#/ride/${encodeURIComponent(w.id)}`}>Ride</a>
            {w.source !== 'builtin' && (
              <button onClick={() => { deleteWorkout(w.id); setList(allWorkouts()); }}>Delete</button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
