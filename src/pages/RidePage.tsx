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
import { findWorkout, loadKnownTrainer, loadSettings, saveKnownTrainer, saveSettings, type KnownTrainer } from '../workout/library';
import { describeSegment, formatClock, totalDurationS } from '../workout/timeline';
import { useLeaveWarning } from '../ui/leaveWarning';
import { useWakeLock } from '../ui/wakeLock';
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


/** How long a "Start with …" connection may take before we give up and suggest the list. */
const KNOWN_CONNECT_TIMEOUT_MS = 30_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no connection after ${ms / 1000} s`)), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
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
  /** The trainer used last in this browser; "Start with …" reconnects to it without the picker where supported. */
  const [known, setKnown] = useState<KnownTrainer | undefined>(() => loadKnownTrainer(getTransport().kind));
  const [connectingKnown, setConnectingKnown] = useState(false);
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

  // Closing or reloading the tab doesn't unmount the page: release the brake on the way out, or the
  // trainer keeps the last target (best effort; the browser may not finish the write). The ride is autosaved.
  useEffect(() => {
    if (phase !== 'riding') return;
    const h = () => {
      playerRef.current?.end();
      void sessionRef.current?.close();
    };
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, [phase]);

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

  async function start(useKnown = false) {
    setError(undefined);
    beeper.current.unlock();
    const transport = getTransport();
    const rec = new CaptureRecorder('ride', transport.kind);
    recRef.current = rec;
    rec.log(`workout "${workout!.name}" (${workout!.id}), ftp ${ftpW} W`);
    setPhase('connecting');
    setConnectingKnown(useKnown);
    let session: TrainerSession;
    try {
      let raw;
      if (useKnown && known) {
        rec.log(`reconnecting to the known trainer ${known.name ?? known.id}`);
        raw = await transport.rememberedDevice(known.id);
        if (!raw) throw new Error('KnownTrainerUnavailable: this browser no longer has access to it');
      } else {
        raw = await transport.requestDevice({ optionalServices: ALL_OPTIONAL_SERVICES, acceptAllDevices: true });
      }
      session = new TrainerSession(recordDevice(raw, rec), { log: (m) => rec.log(m) });
      sessionRef.current = session;
      // A known trainer that's off or out of range can leave the connect hanging: give up and offer the list.
      await (useKnown ? withTimeout(session.open(), KNOWN_CONNECT_TIMEOUT_MS) : session.open());
      const remembered = { id: raw.id, name: raw.name ?? session.info.name };
      saveKnownTrainer(transport.kind, remembered);
      setKnown(remembered);
    } catch (e) {
      rec.error(String(e));
      const name = known?.name ?? 'the trainer';
      setError(useKnown
        ? `Couldn't reconnect to ${name} by itself (${String(e).replace(/^Error: /, '')}). Make sure it's awake and no other app is connected, then try again, or press "Choose another trainer".`
        : /NotFoundError/.test(String(e)) ? 'No trainer chosen. Make sure no other app is connected to it, then retry.' : String(e));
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

  const canQuickStart = !!known && getTransport().canRemember();
  const knownName = known?.name ?? 'your trainer';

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
          {canQuickStart ? (
            <>
              <button class="primary" onClick={() => start(true)} disabled={phase === 'connecting'}>
                {phase === 'connecting' && connectingKnown ? `Connecting to ${knownName}…` : `Start with ${knownName}`}
              </button>
              <button onClick={() => start(false)} disabled={phase === 'connecting'}>
                {phase === 'connecting' && !connectingKnown ? 'Choose the trainer…' : 'Choose another trainer'}
              </button>
            </>
          ) : (
            <button class="primary" onClick={() => start(false)} disabled={phase === 'connecting'}>
              {phase === 'connecting' ? 'Choose the trainer…' : 'Connect trainer & start'}
            </button>
          )}
          <button onClick={connectHr} disabled={hrState === 'connecting'}>{hrState === 'ready' ? 'Change heart rate strap' : 'Connect heart rate (optional)'}</button>
          <button onClick={toggleSounds} aria-pressed={sounds}>{sounds ? 'Sounds on' : 'Sounds off'}</button>
        </div>
        {known && !canQuickStart && (
          <p class="muted" data-testid="no-remember">This browser can't reconnect to a trainer it has used before, so pick it from the list each time. (<a href="#/advanced">Why, and a Chrome setting that may change it</a>.)</p>
        )}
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
            {formatClock(v.riddenS)} · workout {formatClock(v.elapsedS)} / {formatClock(v.totalS)}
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
          {seg && <>Now: {describeSegment(seg.segment, ftpW, v.intensity)}</>}
          {next && <> · Next: {describeSegment(next, ftpW, v.intensity)}</>}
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
              <tr><td>Time</td><td>{formatClock(summary.riddenS ?? summary.elapsedS)}</td></tr>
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
