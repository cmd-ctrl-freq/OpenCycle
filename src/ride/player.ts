/**
 * Plays an ERG workout on a TrainerSession. Workout time only advances while the rider is
 * actually riding: it waits for a sustained cadence before starting, freezes while paused or
 * reconnecting, and if cadence collapses mid-ride it releases the brake and picks up again by
 * itself once the rider is spinning.
 */
import type { CaptureRecorder } from '../ble/capture';
import type { TrainerSession } from '../trainer/session';
import { PedalGate } from '../trainer/pedalGate';
import type { Reading } from '../trainer/types';
import type { Workout } from '../workout/types';
import { positionAt, segmentStartS, segmentWatts, totalDurationS, type Position } from '../workout/timeline';

export type RideStatus = 'waiting-spin' | 'riding' | 'paused' | 'reconnecting' | 'finished' | 'ended' | 'failed';

export interface RideSample {
  /** workout seconds */
  tS: number;
  /** wall clock, epoch ms (FIT timestamps) */
  at: number;
  /** segment index, for laps */
  seg: number;
  target?: number;
  powerW?: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
}

export interface RideView {
  status: RideStatus;
  /** position in the workout (jumps forward on a skip) */
  elapsedS: number;
  /** time actually spent riding: excludes pauses and waits, and skips don't add to it */
  riddenS: number;
  totalS: number;
  position?: Position;
  target?: number;
  reading: Reading;
  heartRateBpm?: number;
  /** 1 = as written. */
  intensity: number;
  message?: string;
  cue?: string;
  samples: RideSample[];
}

export interface RideSummary {
  workoutId: string;
  workoutName: string;
  startedAt: string;
  status: RideStatus;
  reason?: string;
  ftpW: number;
  intensity: number;
  /** position reached in the workout (skips jump it forward) */
  elapsedS: number;
  /** time actually spent riding; missing on rides saved before 2026-12-13 */
  riddenS?: number;
  avgPowerW?: number;
  maxPowerW?: number;
  avgCadence?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  workKj: number;
  drops: number;
  samples: RideSample[];
}

export interface PlayerOptions {
  ftpW: number;
  tickMs?: number;
  /** >1 speeds the workout clock up (simulator demos and end-to-end tests only). */
  timeScale?: number;
  spinRpm?: number;
  startHoldMs?: number;
  resumeHoldMs?: number;
  lowCadenceRpm?: number;
  lowCadenceMs?: number;
  /** Hard ceiling on any target, whatever the file or intensity says. */
  maxW?: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const CUE_SHOW_S = 12;
export const INTENSITY_MIN = 0.5;
export const INTENSITY_MAX = 1.5;

export class WorkoutPlayer {
  readonly view: RideView;
  private readonly o: Required<PlayerOptions>;
  private listeners = new Set<(v: RideView) => void>();
  private endRequested = false;
  private pauseRequested = false;
  private resumeRequested = false;
  private skipRequested = false;
  private gate: PedalGate;
  private resumeStatus: RideStatus = 'waiting-spin';
  private readonly startedAt = new Date().toISOString();
  private workJ = 0;
  private powerSum = 0;
  private powerN = 0;
  private cadSum = 0;
  private cadN = 0;
  private lastSampleS = -1;
  private heartRate?: () => number | undefined;

  constructor(
    private readonly session: TrainerSession,
    readonly workout: Workout,
    opts: PlayerOptions,
    private readonly rec?: CaptureRecorder,
  ) {
    this.o = {
      tickMs: 250, timeScale: 1, spinRpm: 50, startHoldMs: 3000, resumeHoldMs: 2000,
      lowCadenceRpm: 35, lowCadenceMs: 4000, maxW: 1500, ...opts,
    };
    this.gate = new PedalGate(this.o.spinRpm, this.o.startHoldMs);
    this.view = {
      status: 'waiting-spin',
      elapsedS: 0,
      riddenS: 0,
      totalS: totalDurationS(workout),
      reading: { t: 0 },
      intensity: 1,
      message: `Start pedaling: the workout begins once you hold ${this.o.spinRpm}+ rpm.`,
      samples: [],
      position: positionAt(workout, 0),
    };
  }

  onUpdate(cb: (v: RideView) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Releases the brake and freezes the clock until resume(). */
  pause(): void { this.pauseRequested = true; }
  /** Continues once the rider is spinning again. */
  resume(): void { this.resumeRequested = true; }
  skip(): void { this.skipRequested = true; }
  /** Ends the ride now; the brake is released. */
  end(): void {
    if (this.endRequested) return;
    this.endRequested = true;
    void this.session.releaseNow();
  }

  /** Attaches (or detaches) a heart rate source; it can change mid-ride. */
  setHeartRateSource(fn: (() => number | undefined) | undefined): void {
    this.heartRate = fn;
  }

  adjust(delta: number): void {
    const v = Math.round((this.view.intensity + delta) * 100) / 100;
    this.view.intensity = Math.min(INTENSITY_MAX, Math.max(INTENSITY_MIN, v));
    this.rec?.mark(`intensity ${Math.round(this.view.intensity * 100)}%`);
    this.applyTarget();
    this.emit();
  }

  private emit() {
    for (const l of this.listeners) l(this.view);
  }

  private computeTarget(): number | undefined {
    const p = this.view.position;
    if (!p) return undefined;
    const w = segmentWatts(p.segment, p.offsetS, this.o.ftpW);
    if (w === undefined) return undefined;
    return Math.max(0, Math.min(this.o.maxW, Math.round(w * this.view.intensity)));
  }

  private applyTarget() {
    const t = this.view.status === 'riding' ? this.computeTarget() : undefined;
    this.view.target = t;
    this.session.setTarget(t);
  }

  private refusalMessage?: string;
  /** Tells the rider when the trainer refuses the current target (e.g. below its minimum power). */
  private showRefusal() {
    const ref = this.session.refused;
    const msg = ref && ref.watts === this.view.target
      ? `The trainer refused ${ref.watts} W (${ref.detail}), so it may still be holding the previous target. Try +5% / −5%, or Pause.`
      : undefined;
    if (msg === this.refusalMessage) return;
    if (msg) this.rec?.mark(`target refused: ${ref!.watts} W`);
    if (msg || this.view.message === this.refusalMessage) this.view.message = msg;
    this.refusalMessage = msg;
  }

  private setStatus(s: RideStatus, message?: string) {
    this.refusalMessage = undefined; // the new status's message replaces it; showRefusal() re-shows it if still true
    if (this.view.status !== s) this.rec?.mark(`ride: ${s}${message ? ` (${message})` : ''}`);
    this.view.status = s;
    this.view.message = message;
  }

  private finish(status: RideStatus, reason?: string): RideSummary {
    this.setStatus(status, reason);
    this.view.target = undefined;
    this.session.setTarget(undefined);
    const avg = (sum: number, n: number) => (n ? Math.round((sum / n) * 10) / 10 : undefined);
    const hr = this.view.samples.map((x) => x.heartRateBpm).filter((x): x is number => x !== undefined);
    const pw = this.view.samples.map((x) => x.powerW).filter((x): x is number => x !== undefined);
    const summary: RideSummary = {
      workoutId: this.workout.id,
      workoutName: this.workout.name,
      startedAt: this.startedAt,
      status,
      reason,
      ftpW: this.o.ftpW,
      intensity: this.view.intensity,
      elapsedS: Math.round(this.view.elapsedS),
      riddenS: Math.round(this.view.riddenS),
      avgPowerW: avg(this.powerSum, this.powerN),
      maxPowerW: pw.length ? Math.max(...pw) : undefined,
      avgCadence: avg(this.cadSum, this.cadN),
      avgHeartRate: hr.length ? Math.round(hr.reduce((a, b) => a + b, 0) / hr.length) : undefined,
      maxHeartRate: hr.length ? Math.max(...hr) : undefined,
      workKj: Math.round(this.workJ / 100) / 10,
      drops: this.session.drops,
      samples: this.view.samples,
    };
    if (this.rec) this.rec.capture.summary = { ...summary, samples: undefined } as unknown as Record<string, unknown>;
    this.emit();
    return summary;
  }

  async run(): Promise<RideSummary> {
    this.session.setTarget(undefined);
    let last = performance.now();
    let lowSince: number | undefined;
    for (;;) {
      await sleep(this.o.tickMs);
      const now = performance.now();
      const dt = now - last;
      last = now;
      const r = this.session.telemetry.current(now);
      this.view.reading = r;
      this.view.heartRateBpm = this.heartRate?.();

      if (this.endRequested) return this.finish('ended', 'Ride ended. Brake released.');
      if (this.session.state === 'lost') return this.finish('failed', 'Lost the trainer connection and could not reconnect.');
      if (this.session.state !== 'ready') {
        if (this.view.status !== 'reconnecting') {
          // The rider may stop pedalling during the outage, so don't bring the load back on its own:
          // the trainer is released on reconnect and the workout waits for a spin-up again.
          this.resumeStatus = this.view.status === 'paused' ? 'paused' : 'waiting-spin';
          this.view.target = undefined;
          this.session.setTarget(undefined);
          this.setStatus('reconnecting', 'Connection dropped. Reconnecting… the clock is paused.');
        }
        this.emit();
        continue;
      }
      if (this.view.status === 'reconnecting') {
        if (this.resumeStatus === 'waiting-spin') {
          this.gate = new PedalGate(this.o.spinRpm, this.o.resumeHoldMs);
          this.setStatus('waiting-spin', `Reconnected. Spin up to ${this.o.spinRpm}+ rpm: the workout continues once you're spinning.`);
        } else {
          this.setStatus(this.resumeStatus);
        }
        lowSince = undefined;
        this.applyTarget();
      }

      if (this.pauseRequested) {
        this.pauseRequested = false;
        if (this.view.status !== 'paused') {
          this.setStatus('paused', 'Paused. Brake released.');
          void this.session.releaseNow();
          this.view.target = undefined;
        }
      }
      if (this.view.status === 'paused') {
        if (this.resumeRequested) {
          this.resumeRequested = false;
          this.gate = new PedalGate(this.o.spinRpm, this.o.resumeHoldMs);
          this.setStatus('waiting-spin', `Spin up to ${this.o.spinRpm}+ rpm: the workout continues once you're spinning.`);
        }
        this.emit();
        continue;
      }
      this.resumeRequested = false;

      if (this.view.status === 'waiting-spin') {
        if (!this.gate.update(r.cadenceRpm, now)) {
          this.emit();
          continue;
        }
        this.setStatus('riding');
        lowSince = undefined;
        this.applyTarget();
      }

      // riding
      this.view.riddenS += (dt / 1000) * this.o.timeScale;
      if (this.skipRequested) {
        this.skipRequested = false;
        const p = this.view.position;
        if (p) {
          this.view.elapsedS = segmentStartS(this.workout, p.index + 1);
          this.rec?.mark(`skip to segment ${p.index + 1}`);
        }
      } else {
        this.view.elapsedS += (dt / 1000) * this.o.timeScale;
      }
      this.view.position = positionAt(this.workout, this.view.elapsedS);
      if (!this.view.position) {
        this.view.elapsedS = this.view.totalS;
        return this.finish('finished', 'Workout complete.');
      }
      this.applyTarget();
      this.showRefusal();

      if (r.powerW !== undefined) {
        this.workJ += r.powerW * (dt / 1000);
        this.powerSum += r.powerW;
        this.powerN++;
      }
      if (r.cadenceRpm !== undefined && r.cadenceRpm > 0) {
        this.cadSum += r.cadenceRpm;
        this.cadN++;
      }
      const sec = Math.floor(this.view.elapsedS);
      if (sec !== this.lastSampleS) {
        this.lastSampleS = sec;
        this.view.samples.push({
          tS: sec, at: Date.now(), seg: this.view.position.index, target: this.view.target,
          powerW: r.powerW, cadenceRpm: r.cadenceRpm, heartRateBpm: this.view.heartRateBpm,
        });
      }
      const cue = [...this.workout.cues].reverse().find((c) => c.atS <= this.view.elapsedS);
      this.view.cue = cue && this.view.elapsedS - cue.atS < CUE_SHOW_S ? cue.text : undefined;

      // Free segments have no brake, so low cadence there is fine (e.g. a coast). No cadence at all (readings
      // stopped arriving while still connected) counts as low: don't leave the brake on blind.
      if (this.view.target !== undefined && (r.cadenceRpm ?? 0) < this.o.lowCadenceRpm) {
        lowSince ??= now;
        if (now - lowSince >= this.o.lowCadenceMs) {
          void this.session.releaseNow();
          this.view.target = undefined;
          this.gate = new PedalGate(this.o.spinRpm, this.o.resumeHoldMs);
          this.setStatus('waiting-spin', `Cadence dropped below ${this.o.lowCadenceRpm} rpm, so the brake was released. Spin up to ${this.o.spinRpm}+ rpm to continue.`);
        }
      } else {
        lowSince = undefined;
      }
      this.emit();
    }
  }
}
