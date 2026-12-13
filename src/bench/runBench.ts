/**
 * Runs the Tier 2 bench plan against a TrainerSession, with the rider in charge:
 * STOP releases the brake at once, "too hard" lowers every target by 20%, and if cadence
 * collapses under ERG the brake is released and the test pauses until the rider resumes.
 */
import type { CaptureRecorder } from '../ble/capture';
import type { TrainerSession } from '../trainer/session';
import type { ControlPath, Reading } from '../trainer/types';
import { TAIL_MS, analyzeTransition, judgePath, mean, type PathResult, type Sample, type Transition } from './analyze';
import { MIN_TARGET_W, type BenchStep } from './plan';
import { PedalGate } from '../trainer/pedalGate';

export type BenchStatus = 'running' | 'paused' | 'waiting' | 'reconnecting' | 'done' | 'stopped' | 'failed';

export interface BenchView {
  status: BenchStatus;
  stepIndex: number;
  step?: BenchStep;
  stepElapsedMs: number;
  target?: number;
  reading: Reading;
  /** Multiplier from "too hard" presses. */
  intensity: number;
  message?: string;
  transitions: Transition[];
  results: PathResult[];
  /** Last ~90 s of target vs power, for the chart. */
  history: { t: number; target?: number; powerW?: number }[];
}

export interface BenchSummary {
  status: BenchStatus;
  reason?: string;
  liveData: boolean;
  transitions: Transition[];
  results: PathResult[];
  intensity: number;
  drops: number;
  firmware?: string;
  telemetrySources: Record<string, string>;
  notifications: { cps: number; ibd: number };
}

export interface BenchOptions {
  tickMs?: number;
  /** How long past the first free spin to wait for power and cadence before giving up. */
  liveDataGraceMs?: number;
  /** Resistance only comes on once cadence has held this for `spinHoldMs`. */
  spinRpm?: number;
  /** Hold time to end a free spin (longer) and to resume after a pause (shorter). */
  spinHoldMs?: number;
  resumeHoldMs?: number;
  lowCadenceRpm?: number;
  lowCadenceMs?: number;
}

const HISTORY_MS = 90_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class BenchRunner {
  readonly view: BenchView;
  private listeners = new Set<(v: BenchView) => void>();
  private stopRequested = false;
  private finishRequested = false;
  private continueRequested = false;
  private resumeRequested = false;
  private adjustedThisStep = false;
  private liveSeen = false;
  private readonly o: Required<BenchOptions>;

  constructor(
    private readonly session: TrainerSession,
    readonly steps: BenchStep[],
    private readonly rec?: CaptureRecorder,
    opts: BenchOptions = {},
  ) {
    this.o = { tickMs: 250, liveDataGraceMs: 90_000, lowCadenceRpm: 35, lowCadenceMs: 4000, spinRpm: 50, spinHoldMs: 5000, resumeHoldMs: 2000, ...opts };
    this.view = {
      status: 'running', stepIndex: 0, stepElapsedMs: 0, reading: { t: 0 }, intensity: 1,
      transitions: [], results: [], history: [],
    };
  }

  onUpdate(cb: (v: BenchView) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Emergency stop: brake released immediately, test ends. */
  stop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    this.rec?.mark('STOP pressed');
    void this.session.releaseNow();
  }

  /** Lowers every remaining target (and the current one) by 20%. */
  tooHard(): void {
    this.view.intensity = Math.max(0.4, Math.round(this.view.intensity * 0.8 * 100) / 100);
    this.adjustedThisStep = true;
    this.rec?.mark(`too hard: intensity ${this.view.intensity}`);
    const s = this.view.step;
    if (s?.kind === 'erg' && this.view.status === 'running') {
      this.view.target = this.scaled(s);
      this.session.setTarget(this.view.target);
    }
    this.emit();
  }

  resume(): void { this.resumeRequested = true; }
  continue(): void { this.continueRequested = true; }
  /** At a break: skip the remaining mini-sessions and finish normally. */
  finish(): void { this.finishRequested = true; this.continueRequested = true; }

  private pauseMessage(): string {
    return `Cadence fell below ${this.o.lowCadenceRpm} rpm, so the brake was released. Press Resume, then spin up: resistance comes back once you're spinning (or press Too hard first).`;
  }

  private scaled(s: BenchStep): number {
    return Math.max(MIN_TARGET_W, Math.round((s.targetW ?? 0) * this.view.intensity));
  }

  private emit() {
    for (const l of this.listeners) l(this.view);
  }

  private end(status: BenchStatus, reason?: string): BenchSummary {
    this.session.setTarget(undefined);
    this.view.status = status;
    this.view.target = undefined;
    this.view.message = reason;
    this.rec?.mark(`end: ${status}${reason ? ` (${reason})` : ''}`);
    const summary: BenchSummary = {
      status,
      reason,
      liveData: this.liveSeen,
      transitions: this.view.transitions,
      results: this.view.results,
      intensity: this.view.intensity,
      drops: this.session.drops,
      firmware: this.session.info.firmware,
      telemetrySources: this.session.telemetry.sources(),
      notifications: { ...this.session.telemetry.counts },
    };
    if (this.rec) this.rec.capture.summary = summary as unknown as Record<string, unknown>;
    this.emit();
    return summary;
  }

  async run(): Promise<BenchSummary> {
    let prevErg: { path: ControlPath; targetW: number; endPowerW?: number } | undefined;
    const pathsFailed = new Set<ControlPath>();

    for (let i = 0; i < this.steps.length; i++) {
      const step = this.steps[i];
      if (this.stopRequested) return this.end('stopped', 'Stopped by rider. Brake released.');
      if (step.path && pathsFailed.has(step.path)) continue;
      this.view.stepIndex = i;
      this.view.step = step;
      this.view.stepElapsedMs = 0;
      this.adjustedThisStep = false;

      if (step.kind === 'break') {
        this.session.setTarget(undefined);
        this.view.target = undefined;
        this.view.status = 'waiting';
        this.view.message = undefined;
        this.rec?.mark(`step ${i}: break`);
        this.emit();
        this.continueRequested = false;
        while (!this.continueRequested && !this.stopRequested) await sleep(this.o.tickMs);
        if (this.stopRequested) return this.end('stopped', 'Stopped by rider. Brake released.');
        if (this.finishRequested) return this.finishAll();
        this.view.status = 'running';
        prevErg = undefined;
        continue;
      }

      if (step.path && this.session.activePath !== step.path) {
        try {
          await this.session.usePath(step.path);
        } catch (e) {
          this.rec?.error(String(e));
          pathsFailed.add(step.path);
          this.view.results.push({ path: step.path, verdict: 'unavailable', text: `Could not take control: ${String(e)}` });
          prevErg = undefined;
          continue;
        }
      }

      const target = step.kind === 'erg' ? this.scaled(step) : undefined;
      this.view.target = target;
      this.session.setTarget(target);
      this.rec?.mark(`step ${i}: ${step.label}${target !== undefined ? ` -> ${target} W` : ''}`);

      const outcome = await this.runStep(step, i);
      if (outcome !== 'ok') return outcome;

      if (step.kind === 'erg' && step.path && this.view.target !== undefined) {
        if (prevErg && prevErg.path === step.path && prevErg.targetW !== this.view.target) {
          const t = analyzeTransition(step.path, prevErg.targetW, this.view.target, this.samples, step.durationMs, prevErg.endPowerW);
          if (this.adjustedThisStep) t.adjusted = true;
          this.view.transitions.push(t);
          this.rec?.log(`transition ${t.fromW}->${t.toW} W: ${t.verdict}, settle ${t.settleMs ?? '-'} ms, steady ${t.steadyW ?? '-'} W`);
        }
        prevErg = { path: step.path, targetW: this.view.target, endPowerW: this.tailPower(step.durationMs) };
      } else {
        prevErg = undefined;
      }

      const next = this.steps[i + 1];
      if (step.path && (!next || next.path !== step.path || next.kind === 'break')) this.judge(step.path);
    }
    return this.end('done');
  }

  private finishAll(): BenchSummary {
    return this.end('done', 'Finished early at a break.');
  }

  private judge(path: ControlPath) {
    if (this.view.results.some((r) => r.path === path)) return;
    const r = judgePath(path, this.view.transitions);
    this.view.results.push(r);
    this.rec?.log(`${path}: ${r.verdict} - ${r.text}`);
  }

  private samples: Sample[] = [];

  private tailPower(stepMs: number): number | undefined {
    return mean(this.samples.filter((p) => p.t >= stepMs - TAIL_MS / 1.5 && p.powerW !== undefined).map((p) => p.powerW!));
  }

  /** Runs one timed step. Returns 'ok' or the summary if the test ended. */
  private async runStep(step: BenchStep, index: number): Promise<'ok' | BenchSummary> {
    this.samples = [];
    let elapsed = 0;
    let last = performance.now();
    let lowSince: number | undefined;
    // A drop while paused must come back paused: the brake is off and the rider may have stopped.
    let pausedBeforeDrop = false;
    const firstFree = step.kind === 'free' && !this.liveSeen;
    const spinGate = new PedalGate(this.o.spinRpm, this.o.spinHoldMs);
    const resumeGate = new PedalGate(this.o.spinRpm, this.o.resumeHoldMs);

    const off = this.session.telemetry.onReading((r) => {
      if (this.view.status !== 'running') return;
      this.samples.push({ t: elapsed, powerW: r.powerW, cadenceRpm: r.cadenceRpm });
    });
    try {
      for (;;) {
        await sleep(this.o.tickMs);
        const now = performance.now();
        const dt = now - last;
        last = now;
        if (this.stopRequested) return this.end('stopped', 'Stopped by rider. Brake released.');

        const reading = this.session.telemetry.current(now);
        this.view.reading = reading;
        this.pushHistory(now, reading);

        if (this.session.state === 'lost') return this.end('failed', 'Lost the trainer connection and could not reconnect.');
        if (this.session.state !== 'ready') {
          if (this.view.status !== 'reconnecting') pausedBeforeDrop = this.view.status === 'paused';
          this.view.status = 'reconnecting';
          this.view.message = 'Connection dropped. Reconnecting…';
          this.emit();
          continue;
        }
        if (this.view.status === 'reconnecting') {
          if (pausedBeforeDrop) {
            // Still paused: Resume and a spin-up are needed, and these samples stay out of the analysis.
            this.view.status = 'paused';
            this.view.message = this.pauseMessage();
            this.rec?.mark(`step ${index}: reconnected, still paused`);
          } else {
            this.view.status = 'running';
            this.view.message = undefined;
            this.rec?.mark(`step ${index}: resumed after reconnect`);
          }
        }

        const spinning = spinGate.update(reading.cadenceRpm, now);
        const respun = resumeGate.update(reading.cadenceRpm, now);

        if (this.view.status === 'paused') {
          if (!this.resumeRequested) { this.emit(); continue; }
          if (!respun) {
            // Never put the brake back on a rider who isn't spinning (they may have stopped to click).
            this.view.message = `Spin up to ${this.o.spinRpm}+ rpm: resistance comes back once you're spinning.`;
            this.emit();
            continue;
          }
          this.resumeRequested = false;
          this.view.status = 'running';
          this.view.message = undefined;
          elapsed = 0;
          this.samples = [];
          lowSince = undefined;
          // "Too hard" may have been pressed while paused: use the current intensity.
          if (step.kind === 'erg') this.view.target = this.scaled(step);
          this.session.setTarget(this.view.target);
          this.rec?.mark(`step ${index}: restarted after pause`);
        }

        elapsed += dt;
        this.view.stepElapsedMs = elapsed;

        if ((reading.cadenceRpm ?? 0) > 0 && (reading.powerW ?? 0) > 0) this.liveSeen = true;

        // No cadence at all (readings stopped arriving) counts as low: don't leave the brake on blind.
        if (step.kind === 'erg' && (reading.cadenceRpm ?? 0) < this.o.lowCadenceRpm) {
          lowSince ??= now;
          if (now - lowSince >= this.o.lowCadenceMs) {
            this.view.status = 'paused';
            this.view.message = this.pauseMessage();
            lowSince = undefined; // a stale reading must not re-pause the moment the rider resumes
            this.rec?.mark(`step ${index}: paused, low cadence ${reading.cadenceRpm} rpm`);
            void this.session.releaseNow();
            this.emit();
            continue;
          }
        } else {
          lowSince = undefined;
        }

        if (elapsed >= step.durationMs) {
          if (step.kind === 'free' && !spinning) {
            if (firstFree && !this.liveSeen && elapsed >= step.durationMs + this.o.liveDataGraceMs)
              return this.end('failed', 'No power or cadence came from the trainer while pedaling. Send the capture.');
            this.view.message = this.liveSeen || !firstFree
              ? `Spin up to ${this.o.spinRpm}+ rpm and hold it: resistance starts once you're spinning.`
              : 'Waiting for power and cadence: start pedaling.';
            this.emit();
            continue;
          }
          this.view.message = undefined;
          this.emit();
          return 'ok';
        }
        this.emit();
      }
    } finally {
      off();
    }
  }

  private pushHistory(now: number, r: Reading) {
    const h = this.view.history;
    h.push({ t: now, target: this.view.status === 'running' ? this.view.target : undefined, powerW: r.powerW });
    while (h.length && now - h[0].t > HISTORY_MS) h.shift();
  }
}
