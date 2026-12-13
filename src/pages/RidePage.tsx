import { useEffect, useRef, useState } from 'preact/hooks';
import { getTransport, isSimMode } from '../ble';
import { CaptureRecorder, downloadCapture, recordDevice } from '../ble/capture';
import { ALL_OPTIONAL_SERVICES, SVC } from '../protocols/uuids';
import { TrainerSession } from '../trainer/session';
import { HeartRateMonitor, type HrState } from '../trainer/heartRate';
import { PATH_NAME } from '../trainer/types';
import { WorkoutPlayer, type RideSummary, type RideView } from '../ride/player';
import { RideAutosaver, getRideStore } from '../ride/store';
import { Beeper, cueDue } from '../ride/sounds';
import { encodeRideFit } from '../export/fit';
import { findWorkout, loadSettings, saveSettings } from '../workout/library';
import { describeSegment, formatClock, totalDurationS } from '../workout/timeline';
import { useLeaveWarning } from '../ui/leaveWarning';
import { WorkoutChart } from '../ui/WorkoutChart';
import { downloadFile, rideFileName } from '../ui/download';

type Phase = 'ready' | 'connecting' | 'riding' | 'done';

/** `?rideScale=20` runs the workout clock 20× faster. Simulator only. */
function rideScale(): number {
  if (!isSimMode()) return 1;
  const v = Number(new URLSearchParams(location.search).get('rideScale'));
  return v >= 1 && v <= 100 ? v : 1;
}

const fmt = (x: number | undefined) => (x === undefined ? '–' : `${Math.round(x)}`);
const HR_STATE: Record<HrState, string> = { connecting: 'connecting…', ready: '', reconnecting: 'reconnecting…', lost: 'lost', closed: '' };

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

/** Asks before closing the tab mid-ride. The ride is autosaved either way. */
export function RidePage({ id }: { id: string }) {
  const workout = findWorkout(id);
  const settings = loadSettings();
  const ftp = settings.ftpW;
  const [phase, setPhase] = useState<Phase>('ready');
  const [view, setView] = useState<RideView>();
  const [summary, setSummary] = useState<RideSummary>();
  const [error, setError] = useState<string>();
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [sounds, setSounds] = useState(settings.sounds !== false);
  const [hrState, setHrState] = useState<HrState | undefined>();
  const [hrError, setHrError] = useState<string>();
  const [saveNote, setSaveNote] = useState<string>();
  const [captureNote, setCaptureNote] = useState<string>();
  const playerRef = useRef<WorkoutPlayer | undefined>(undefined);
  const sessionRef = useRef<TrainerSession | undefined>(undefined);
  const recRef = useRef<CaptureRecorder | undefined>(undefined);
  const hrRef = useRef<HeartRateMonitor | undefined>(undefined);
  const saverRef = useRef<RideAutosaver | undefined>(undefined);
  const beeper = useRef(new Beeper());
  const lastCue = useRef<{ seg?: number; remaining?: number; status?: string }>({});
  useWakeLock(phase === 'riding');
  const [finishing, setFinishing] = useState(false);
  useLeaveWarning(phase === 'riding' || finishing,
    finishing ? 'Your ride is still being saved. Leave anyway?' : 'Leave this page? Your ride will end here (it is saved).');

  useEffect(() => () => {
    playerRef.current?.end();
    void sessionRef.current?.close();
    void hrRef.current?.close();
    beeper.current.close();
  }, []);

  useEffect(() => { beeper.current.muted = !sounds; }, [sounds]);

  // Interval sounds, driven by the player's view.
  useEffect(() => {
    if (!view || !workout) return;
    const last = lastCue.current;
    const pos = view.position;
    if (view.status === 'finished' && last.status !== 'finished') beeper.current.play('finish');
    else if (view.status === 'riding' && pos) {
      const hasNext = pos.index < workout.segments.length - 1;
      if (last.seg !== undefined && pos.index !== last.seg) beeper.current.play('change');
      else if (last.seg === pos.index) {
        const cue = cueDue(last.remaining, pos.remainingS, hasNext);
        if (cue) beeper.current.play(cue);
      }
    }
    lastCue.current = { seg: pos?.index, remaining: pos?.remainingS, status: view.status };
  }, [view]);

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

  function toggleSounds() {
    const next = !sounds;
    setSounds(next);
    saveSettings({ ...loadSettings(), sounds: next });
    if (next) beeper.current.unlock();
  }

  async function connectHr() {
    setHrError(undefined);
    beeper.current.unlock();
    try {
      const transport = getTransport();
      const dev = await transport.requestDevice({ services: [SVC.heartRate], optionalServices: [SVC.heartRate, SVC.deviceInfo] });
      await hrRef.current?.close();
      const hr = new HeartRateMonitor(dev);
      hrRef.current = hr;
      hr.onState(setHrState);
      setHrState('connecting');
      await hr.open();
      setHrState(hr.state);
      playerRef.current?.setHeartRateSource(() => hr.current());
      recRef.current?.log(`heart rate strap: ${dev.name ?? dev.id}`);
    } catch (e) {
      setHrState(undefined);
      setHrError(/NotFoundError/.test(String(e)) ? 'No strap chosen. Wet the strap and close other apps using it, then retry.' : String(e));
    }
  }

  async function start() {
    setError(undefined);
    beeper.current.unlock();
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
    const hr = hrRef.current;
    if (hr) player.setHeartRateSource(() => hr.current());
    const saver = new RideAutosaver(getRideStore(), {
      workout: workout!, ftpW, trainer: session.info.name, heartRateStrap: hr?.name,
    }, rec);
    saverRef.current = saver;
    saver.attach(player);
    player.onUpdate((v) => setView({ ...v }));
    setView({ ...player.view });
    setPhase('riding');
    const s = await player.run();
    setSummary(s);
    setPhase('done');
    setFinishing(true);
    // Let go of the trainer straight away; don't make it wait on the save.
    const closed = session.close();
    await saver.finish(s);
    setFinishing(false);
    setSaveNote(saver.error ?? (s.samples.length ? 'Saved to your ride history.' : undefined));
    setCaptureNote(saver.captureError);
    await closed;
  }

  const hrBadge = hrState && (
    <span class="muted"> · HR {hrRef.current?.name ?? ''} {HR_STATE[hrState]}</span>
  );

  if (phase === 'ready' || phase === 'connecting') {
    return (
      <div class="panel">
        <h2>{workout.name}</h2>
        <p class="muted">{formatClock(total)}{needsFtp ? ` · FTP ${ftpW} W` : ''}{hrBadge}</p>
        {workout.description && <p>{workout.description}</p>}
        <WorkoutChart workout={workout} ftpW={ftpW} height={120} />
        <ul class="segments">
          {workout.segments.slice(0, 12).map((s, i) => <li key={i}>{describeSegment(s, ftpW)}</li>)}
          {workout.segments.length > 12 && <li class="muted">…and {workout.segments.length - 12} more</li>}
        </ul>
        <p class="muted">The workout starts when you're spinning (50+ rpm). If your cadence drops, the brake lets go and picks up again when you spin.</p>
        <div class="row">
          <button class="primary" onClick={start} disabled={phase === 'connecting'}>
            {phase === 'connecting' ? 'Choose the trainer…' : 'Connect trainer & start'}
          </button>
          <button onClick={connectHr} disabled={hrState === 'connecting'}>{hrState === 'ready' ? 'Change heart rate strap' : 'Connect heart rate (optional)'}</button>
          <button onClick={toggleSounds} aria-pressed={sounds}>{sounds ? 'Sounds on' : 'Sounds off'}</button>
        </div>
        {error && <p class="bad">{error}</p>}
        {hrError && <p class="bad">{hrError}</p>}
      </div>
    );
  }

  const player = playerRef.current;
  const v = view;
  if (!player || !v) return null;
  const seg = v.position;
  const next = seg ? workout.segments[seg.index + 1] : undefined;
  const live = phase === 'riding';
  const showHr = hrState !== undefined || v.heartRateBpm !== undefined;

  return (
    <>
      <div class="panel ride">
        <div class="row spread">
          <h2>{workout.name}</h2>
          <span class="muted" data-testid="ride-clock">
            {formatClock(v.elapsedS)} / {formatClock(v.totalS)}
            {v.intensity !== 1 && ` · ${Math.round(v.intensity * 100)}%`}
            {sessionRef.current?.activePath && ` · ${PATH_NAME[sessionRef.current.activePath]}`}
            {hrBadge}
          </span>
        </div>
        <div class="big">
          <div><span class="label">Target</span><span class="value" data-testid="ride-target">{v.target === undefined ? 'free' : v.target}</span><span class="unit">{v.target === undefined ? '' : 'W'}</span></div>
          <div><span class="label">Power</span><span class="value">{fmt(v.reading.powerW)}</span><span class="unit">W</span></div>
          <div><span class="label">Cadence</span><span class="value">{fmt(v.reading.cadenceRpm)}</span><span class="unit">rpm</span></div>
          {showHr && <div><span class="label">Heart rate</span><span class="value" data-testid="ride-hr">{fmt(v.heartRateBpm)}</span><span class="unit">bpm</span></div>}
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
            <button onClick={toggleSounds} aria-pressed={sounds}>{sounds ? 'Sounds on' : 'Sounds off'}</button>
            {hrState !== 'ready' && <button onClick={connectHr}>Connect HR</button>}
            <button class="stop" onClick={() => {
              if (confirmEnd) player.end();
              else { setConfirmEnd(true); setTimeout(() => setConfirmEnd(false), 3000); }
            }}>{confirmEnd ? 'Tap again to end' : 'End ride'}</button>
          </div>
        )}
        {live && saverRef.current?.error && <p class="bad">{saverRef.current.error}</p>}
        {hrError && <p class="bad">{hrError}</p>}
      </div>

      {phase === 'done' && summary && (
        <div class="panel">
          <h2>{summary.status === 'finished' ? 'Workout complete' : summary.status === 'failed' ? 'Ride stopped' : 'Ride ended'}</h2>
          {summary.reason && <p class={summary.status === 'failed' ? 'bad' : 'muted'} data-testid="ride-result">{summary.reason}</p>}
          <table class="kv">
            <tbody>
              <tr><td>Time</td><td>{formatClock(summary.elapsedS)}</td></tr>
              <tr><td>Average / max power</td><td>{fmt(summary.avgPowerW)} / {fmt(summary.maxPowerW)} W</td></tr>
              <tr><td>Average cadence</td><td>{fmt(summary.avgCadence)} rpm</td></tr>
              {summary.avgHeartRate !== undefined && <tr><td>Average / max heart rate</td><td>{summary.avgHeartRate} / {summary.maxHeartRate} bpm</td></tr>}
              <tr><td>Work</td><td>{summary.workKj} kJ</td></tr>
              {summary.drops > 0 && <tr><td>Connection drops</td><td>{summary.drops}</td></tr>}
            </tbody>
          </table>
          {saveNote && <p class={saverRef.current?.error ? 'bad' : 'good'} data-testid="ride-saved">{saveNote}</p>}
          {captureNote && <p class="warn">{captureNote} Download it with the button below before leaving this page.</p>}
          <div class="row">
            <button class="primary" disabled={!summary.samples.length}
              onClick={() => downloadFile(rideFileName(summary.startedAt, summary.workoutName, 'fit'), encodeRideFit(summary.samples))}>Download FIT</button>
            <button onClick={() => downloadFile(rideFileName(summary.startedAt, summary.workoutName, 'json'), JSON.stringify(summary, null, 1), 'application/json')}>Download ride data</button>
            <button onClick={() => recRef.current && downloadCapture(recRef.current, 'ride')}>Download trainer log</button>
            <a class="button" href="#/rides">Ride history</a>
          </div>
        </div>
      )}
    </>
  );
}
