import { useEffect, useRef, useState } from 'preact/hooks';
import { getTransport, isSimMode } from '../ble';
import { CaptureRecorder, downloadCapture, recordDevice } from '../ble/capture';
import { ALL_OPTIONAL_SERVICES } from '../protocols/uuids';
import { TrainerSession } from '../trainer/session';
import { PATH_NAME } from '../trainer/types';
import { WorkoutPlayer, type RideSummary, type RideView } from '../ride/player';
import { findWorkout, loadSettings } from '../workout/library';
import { describeSegment, formatClock, totalDurationS } from '../workout/timeline';
import { WorkoutChart } from '../ui/WorkoutChart';

type Phase = 'ready' | 'connecting' | 'riding' | 'done';

/** `?rideScale=20` runs the workout clock 20× faster. Simulator only. */
function rideScale(): number {
  if (!isSimMode()) return 1;
  const v = Number(new URLSearchParams(location.search).get('rideScale'));
  return v >= 1 && v <= 100 ? v : 1;
}

const fmt = (x: number | undefined) => (x === undefined ? '–' : `${Math.round(x)}`);

function download(name: string, data: unknown) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Keeps the screen awake during a ride, where the browser supports it. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let cancelled = false;
    const acquire = () => {
      navigator.wakeLock.request('screen').then((l) => { if (cancelled) void l.release(); else lock = l; }).catch(() => undefined);
    };
    acquire();
    const onVis = () => { if (document.visibilityState === 'visible') acquire(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release();
    };
  }, [active]);
}

export function RidePage({ id }: { id: string }) {
  const workout = findWorkout(id);
  const ftp = loadSettings().ftpW;
  const [phase, setPhase] = useState<Phase>('ready');
  const [view, setView] = useState<RideView>();
  const [summary, setSummary] = useState<RideSummary>();
  const [error, setError] = useState<string>();
  const [confirmEnd, setConfirmEnd] = useState(false);
  const playerRef = useRef<WorkoutPlayer | undefined>(undefined);
  const sessionRef = useRef<TrainerSession | undefined>(undefined);
  const recRef = useRef<CaptureRecorder | undefined>(undefined);
  useWakeLock(phase === 'riding');

  useEffect(() => () => {
    playerRef.current?.end();
    void sessionRef.current?.close();
  }, []);

  if (!workout) return <div class="panel"><p class="bad">Workout not found.</p><a href="#/workouts">Back to workouts</a></div>;
  const needsFtp = workout.segments.some((s) => s.unit === 'ftp' && s.kind !== 'free');
  if (needsFtp && !ftp) {
    return (
      <div class="panel">
        <h2>{workout.name}</h2>
        <p class="warn">This workout is written in % of FTP. Set your FTP on the <a href="#/workouts">workouts page</a> first.</p>
      </div>
    );
  }
  const ftpW = ftp ?? 200;
  const total = totalDurationS(workout);

  async function start() {
    setError(undefined);
    const transport = getTransport();
    const rec = new CaptureRecorder('ride', transport.kind);
    recRef.current = rec;
    rec.log(`workout "${workout!.name}" (${workout!.id}), ftp ${ftpW} W`);
    setPhase('connecting');
    let session: TrainerSession;
    try {
      const raw = await transport.requestDevice({ optionalServices: ALL_OPTIONAL_SERVICES, acceptAllDevices: true });
      session = new TrainerSession(recordDevice(raw, rec), { log: (m) => rec.log(m) });
      sessionRef.current = session;
      await session.open();
    } catch (e) {
      rec.error(String(e));
      setError(/NotFoundError/.test(String(e)) ? 'No trainer chosen. Make sure no other app is connected to it, then retry.' : String(e));
      setPhase('ready');
      await sessionRef.current?.close(false);
      return;
    }
    const player = new WorkoutPlayer(session, workout!, { ftpW, timeScale: rideScale() }, rec);
    playerRef.current = player;
    player.onUpdate((v) => setView({ ...v }));
    setView({ ...player.view });
    setPhase('riding');
    const s = await player.run();
    setSummary(s);
    setPhase('done');
    await session.close();
  }

  if (phase === 'ready' || phase === 'connecting') {
    return (
      <div class="panel">
        <h2>{workout.name}</h2>
        <p class="muted">{formatClock(total)}{needsFtp ? ` · FTP ${ftpW} W` : ''}</p>
        {workout.description && <p>{workout.description}</p>}
        <WorkoutChart workout={workout} ftpW={ftpW} height={120} />
        <ul class="segments">
          {workout.segments.slice(0, 12).map((s, i) => <li key={i}>{describeSegment(s, ftpW)}</li>)}
          {workout.segments.length > 12 && <li class="muted">…and {workout.segments.length - 12} more</li>}
        </ul>
        <p class="muted">The workout starts when you're spinning (50+ rpm). If your cadence drops, the brake lets go and picks up again when you spin.</p>
        <button class="primary" onClick={start} disabled={phase === 'connecting'}>
          {phase === 'connecting' ? 'Choose the trainer…' : 'Connect trainer & start'}
        </button>
        {error && <p class="bad">{error}</p>}
      </div>
    );
  }

  const player = playerRef.current;
  const v = view;
  if (!player || !v) return null;
  const seg = v.position;
  const next = seg ? workout.segments[seg.index + 1] : undefined;
  const live = phase === 'riding';

  return (
    <>
      <div class="panel ride">
        <div class="row spread">
          <h2>{workout.name}</h2>
          <span class="muted" data-testid="ride-clock">
            {formatClock(v.elapsedS)} / {formatClock(v.totalS)}
            {v.intensity !== 1 && ` · ${Math.round(v.intensity * 100)}%`}
            {sessionRef.current?.activePath && ` · ${PATH_NAME[sessionRef.current.activePath]}`}
          </span>
        </div>
        <div class="big four">
          <div><span class="label">Target</span><span class="value" data-testid="ride-target">{v.target === undefined ? 'free' : v.target}</span><span class="unit">{v.target === undefined ? '' : 'W'}</span></div>
          <div><span class="label">Power</span><span class="value">{fmt(v.reading.powerW)}</span><span class="unit">W</span></div>
          <div><span class="label">Cadence</span><span class="value">{fmt(v.reading.cadenceRpm)}</span><span class="unit">rpm</span></div>
          <div><span class="label">Interval left</span><span class="value">{seg ? formatClock(seg.remainingS) : '–'}</span></div>
        </div>
        {v.cue && <p class="cue">{v.cue}</p>}
        {v.message && <p class={v.status === 'riding' ? 'muted' : 'warn'} data-testid="ride-message">{v.message}</p>}
        <WorkoutChart workout={workout} ftpW={ftpW} elapsedS={v.elapsedS} samples={v.samples} intensity={v.intensity} />
        <p class="muted">
          {seg && <>Now: {describeSegment(seg.segment, ftpW * v.intensity)}</>}
          {next && <> · Next: {describeSegment(next, ftpW * v.intensity)}</>}
        </p>
        {live && (
          <div class="row">
            {v.status === 'paused'
              ? <button class="primary" onClick={() => player.resume()}>Resume</button>
              : <button onClick={() => player.pause()} disabled={v.status !== 'riding'}>Pause</button>}
            <button onClick={() => player.skip()} disabled={v.status !== 'riding'}>Skip interval</button>
            <button onClick={() => player.adjust(-0.05)} aria-label="Easier">−5%</button>
            <button onClick={() => player.adjust(+0.05)} aria-label="Harder">+5%</button>
            <button class="stop" onClick={() => {
              if (confirmEnd) player.end();
              else { setConfirmEnd(true); setTimeout(() => setConfirmEnd(false), 3000); }
            }}>{confirmEnd ? 'Tap again to end' : 'End ride'}</button>
          </div>
        )}
      </div>

      {phase === 'done' && summary && (
        <div class="panel">
          <h2>{summary.status === 'finished' ? 'Workout complete' : summary.status === 'failed' ? 'Ride stopped' : 'Ride ended'}</h2>
          {summary.reason && <p class={summary.status === 'failed' ? 'bad' : 'muted'} data-testid="ride-result">{summary.reason}</p>}
          <table class="kv">
            <tbody>
              <tr><td>Time</td><td>{formatClock(summary.elapsedS)}</td></tr>
              <tr><td>Average power</td><td>{fmt(summary.avgPowerW)} W</td></tr>
              <tr><td>Average cadence</td><td>{fmt(summary.avgCadence)} rpm</td></tr>
              <tr><td>Work</td><td>{summary.workKj} kJ</td></tr>
              {summary.drops > 0 && <tr><td>Connection drops</td><td>{summary.drops}</td></tr>}
            </tbody>
          </table>
          <div class="row">
            <button class="primary" onClick={() => download(`opencycle-ride-${summary.startedAt.replace(/[:.]/g, '-')}.json`, summary)}>Download ride</button>
            <button onClick={() => recRef.current && downloadCapture(recRef.current, 'ride')}>Download trainer capture</button>
            <a class="button" href="#/workouts">Back to workouts</a>
          </div>
        </div>
      )}
    </>
  );
}
