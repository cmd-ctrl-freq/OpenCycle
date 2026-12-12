/**
 * Ride history, kept in this browser (IndexedDB). Rides are saved while they happen, so a
 * closed tab, a crash or a laptop that shuts down only loses the last few seconds.
 */
import type { Workout } from '../workout/types';
import type { RideSample, RideStatus, RideSummary, RideView, WorkoutPlayer } from './player';

export type RecordStatus = RideStatus | 'in-progress' | 'interrupted';

export interface RideRecord {
  id: string;
  startedAt: string;
  /** epoch ms of the last save */
  updatedAt: number;
  status: RecordStatus;
  workout: Workout;
  ftpW: number;
  trainer?: string;
  heartRateStrap?: string;
  summary?: Omit<RideSummary, 'samples'>;
  samples: RideSample[];
}

export interface RideStore {
  put(r: RideRecord): Promise<void>;
  get(id: string): Promise<RideRecord | undefined>;
  all(): Promise<RideRecord[]>;
  delete(id: string): Promise<void>;
}

/** An in-progress ride not saved for this long was cut off (tab closed, crash, power loss). */
export const INTERRUPTED_AFTER_MS = 60_000;
export const AUTOSAVE_MS = 5000;

export function effectiveStatus(r: RideRecord, now = Date.now()): RecordStatus {
  return r.status === 'in-progress' && now - r.updatedAt > INTERRUPTED_AFTER_MS ? 'interrupted' : r.status;
}

export interface RideStats {
  durationS: number;
  avgPowerW?: number;
  maxPowerW?: number;
  avgCadence?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  workKj: number;
}

/** Stats from 1 Hz samples, for rides that never got a summary (interrupted ones). */
export function rideStats(samples: RideSample[]): RideStats {
  const vals = (f: (s: RideSample) => number | undefined) => samples.map(f).filter((x): x is number => x !== undefined);
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : undefined);
  const max = (xs: number[]) => (xs.length ? Math.max(...xs) : undefined);
  const p = vals((s) => s.powerW);
  const c = vals((s) => (s.cadenceRpm ? s.cadenceRpm : undefined));
  const h = vals((s) => s.heartRateBpm);
  const durationS = samples.length ? samples[samples.length - 1].tS - samples[0].tS + 1 : 0;
  return {
    durationS,
    avgPowerW: avg(p),
    maxPowerW: max(p),
    avgCadence: avg(c),
    avgHeartRate: h.length ? Math.round(avg(h)!) : undefined,
    maxHeartRate: max(h),
    workKj: Math.round(p.reduce((a, b) => a + b, 0) / 100) / 10,
  };
}

export class MemoryRideStore implements RideStore {
  private m = new Map<string, string>();
  async put(r: RideRecord) { this.m.set(r.id, JSON.stringify(r)); }
  async get(id: string) { const v = this.m.get(id); return v ? (JSON.parse(v) as RideRecord) : undefined; }
  async all() { return [...this.m.values()].map((v) => JSON.parse(v) as RideRecord); }
  async delete(id: string) { this.m.delete(id); }
}

export class IdbRideStore implements RideStore {
  private db?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('opencycle', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('rides', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('rides', mode);
      const req = op(tx.objectStore('rides'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? req.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  async put(r: RideRecord) { await this.run('readwrite', (s) => s.put(r)); }
  get(id: string) { return this.run('readonly', (s) => s.get(id) as IDBRequest<RideRecord | undefined>); }
  all() { return this.run('readonly', (s) => s.getAll() as IDBRequest<RideRecord[]>); }
  async delete(id: string) { await this.run('readwrite', (s) => s.delete(id)); }
}

let defaultStore: RideStore | undefined;
export function getRideStore(): RideStore {
  defaultStore ??= typeof indexedDB === 'undefined' ? new MemoryRideStore() : new IdbRideStore();
  return defaultStore;
}

const TERMINAL: RecordStatus[] = ['finished', 'ended', 'failed'];

/** Saves a ride as it happens: every AUTOSAVE_MS while riding, and at once when it ends. */
export class RideAutosaver {
  private lastSave = 0;
  private lastStatus?: string;
  private saving: Promise<void> = Promise.resolve();
  readonly record: RideRecord;
  /** Set when a save fails (e.g. storage full); the UI shows it. */
  error?: string;

  constructor(
    private readonly store: RideStore,
    init: Omit<RideRecord, 'id' | 'startedAt' | 'updatedAt' | 'status' | 'samples'>,
  ) {
    const startedAt = new Date().toISOString();
    this.record = { ...init, id: `ride:${startedAt}`, startedAt, updatedAt: Date.now(), status: 'in-progress', samples: [] };
  }

  attach(player: WorkoutPlayer): () => void {
    return player.onUpdate((v) => this.onUpdate(v));
  }

  private onUpdate(v: RideView) {
    const statusChanged = v.status !== this.lastStatus;
    this.lastStatus = v.status;
    if (TERMINAL.includes(v.status)) return; // finish() writes the final version
    if (v.samples.length === 0) return; // nothing worth keeping yet
    if (statusChanged || Date.now() - this.lastSave >= AUTOSAVE_MS) void this.save(v.samples);
  }

  save(samples: RideSample[], status: RecordStatus = 'in-progress', summary?: RideSummary): Promise<void> {
    this.lastSave = Date.now();
    let rest: Omit<RideSummary, 'samples'> | undefined;
    if (summary) {
      const { samples: _omit, ...r } = summary;
      rest = r;
    }
    const rec: RideRecord = { ...this.record, updatedAt: this.lastSave, status, samples: samples.slice(), summary: rest };
    this.saving = this.saving.then(() => this.store.put(rec)).then(
      () => { this.error = undefined; },
      (e) => { this.error = `Could not save the ride: ${String(e)}`; },
    );
    return this.saving;
  }

  /** Final save with the summary. Rides with no samples at all are not kept. */
  async finish(summary: RideSummary): Promise<void> {
    if (!summary.samples.length) {
      await this.saving;
      await this.store.delete(this.record.id).catch(() => undefined);
      return;
    }
    await this.save(summary.samples, summary.status, summary);
  }
}
