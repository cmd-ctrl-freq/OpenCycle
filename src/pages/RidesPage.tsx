import { useEffect, useState } from 'preact/hooks';
import { effectiveStatus, getRideStore, rideStats, type RecordStatus, type RideRecord } from '../ride/store';
import { downloadCapture } from '../ble/capture';
import { encodeRideFit } from '../export/fit';
import { formatClock } from '../workout/timeline';
import { WorkoutChart } from '../ui/WorkoutChart';
import { downloadFile, rideFileName } from '../ui/download';

const STATUS: Record<RecordStatus, { text: string; cls: string }> = {
  finished: { text: 'completed', cls: 'good' },
  ended: { text: 'ended early', cls: 'muted' },
  failed: { text: 'connection lost', cls: 'warn' },
  interrupted: { text: 'interrupted, recovered', cls: 'warn' },
  'in-progress': { text: 'in progress', cls: 'warn' },
  'waiting-spin': { text: 'in progress', cls: 'warn' },
  riding: { text: 'in progress', cls: 'warn' },
  paused: { text: 'in progress', cls: 'warn' },
  reconnecting: { text: 'in progress', cls: 'warn' },
};

const fmt = (x: number | undefined, unit: string) => (x === undefined ? '–' : `${Math.round(x)} ${unit}`);

export function RidesPage() {
  const [rides, setRides] = useState<RideRecord[]>();
  const [captureRideId, setCaptureRideId] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [error, setError] = useState<string>();

  async function load() {
    try {
      const all = await getRideStore().all();
      setRides(all.sort((a, b) => b.startedAt.localeCompare(a.startedAt)));
      setCaptureRideId(await getRideStore().lastCaptureRideId().catch(() => undefined));
    } catch (e) {
      setError(`Could not read ride history: ${String(e)}`);
      setRides([]);
    }
  }
  useEffect(() => { void load(); }, []);

  /** The capture is only loaded when asked for: it can be several MB. */
  async function downloadLastCapture() {
    try {
      const c = await getRideStore().lastCapture();
      if (c) downloadCapture(c.capture, 'ride');
      else setError('The trainer log is no longer saved.');
    } catch (e) {
      setError(`Could not read the trainer log: ${String(e)}`);
    }
  }

  async function remove(id: string) {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      setTimeout(() => setConfirmDelete((c) => (c === id ? undefined : c)), 3000);
      return;
    }
    setConfirmDelete(undefined);
    try {
      await getRideStore().delete(id);
      setError(undefined);
    } catch (e) {
      setError(`Could not delete the ride: ${e instanceof Error ? e.message : String(e)}`);
    }
    await load();
  }

  if (!rides) return <div class="panel"><p class="muted">Loading…</p></div>;

  return (
    <>
      <div class="panel">
        <h2>Ride history</h2>
        <p class="muted">
          Rides are saved in this browser every few seconds while you ride, so a closed tab or a crash only loses the last
          moments. Download a FIT file to upload a ride to Strava, Garmin Connect or intervals.icu.
        </p>
        <p class="muted small">
          The full trainer log (every Bluetooth message, for diagnosing trainer problems) is kept for your most recent
          ride only; each new ride replaces it.
        </p>
        {error && <p class="bad">{error}</p>}
        {!rides.length && !error && <p>No rides yet. <a href="#/workouts">Pick a workout</a>.</p>}
      </div>
      {rides.map((r) => {
        const st = STATUS[effectiveStatus(r)];
        const s = r.summary ?? { ...rideStats(r.samples), elapsedS: undefined, riddenS: undefined };
        const timeS = s.riddenS ?? rideStats(r.samples).durationS;
        const when = new Date(r.startedAt);
        return (
          <div class="panel ride-item" key={r.id} data-testid="ride-item">
            <div class="row spread">
              <h2>{r.workout.name}</h2>
              <span class="muted">{when.toLocaleDateString()} {when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <p>
              <span class={st.cls}>{st.text}</span>
              <span class="muted"> · {formatClock(timeS)} · {fmt(s.avgPowerW, 'W')} avg · {s.workKj} kJ
                {s.avgHeartRate !== undefined && ` · ${s.avgHeartRate} bpm avg`}</span>
            </p>
            {open === r.id && <WorkoutChart workout={r.workout} ftpW={r.ftpW} samples={r.samples} elapsedS={s.elapsedS ?? r.samples.at(-1)?.tS} />}
            <div class="row">
              <button class="primary" disabled={!r.samples.length}
                onClick={() => downloadFile(rideFileName(r.startedAt, r.workout.name, 'fit'), encodeRideFit(r.samples))}>Download FIT</button>
              <button onClick={() => downloadFile(rideFileName(r.startedAt, r.workout.name, 'json'), JSON.stringify(r, null, 1), 'application/json')}>Ride data</button>
              {captureRideId === r.id && (
                <button data-testid="ride-capture" onClick={() => void downloadLastCapture()}>Trainer log</button>
              )}
              <button onClick={() => setOpen(open === r.id ? undefined : r.id)}>{open === r.id ? 'Hide chart' : 'Show chart'}</button>
              <button onClick={() => void remove(r.id)}>{confirmDelete === r.id ? 'Tap again to delete' : 'Delete'}</button>
            </div>
          </div>
        );
      })}
    </>
  );
}
