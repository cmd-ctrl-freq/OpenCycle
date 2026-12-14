/**
 * Ride history, kept in this browser (IndexedDB). Rides are saved while they happen, so a
 * closed tab, a crash or a laptop that shuts down only loses the last few seconds.
 */
import { isSimMode } from '../ble';
import type { Workout } from '../workout/types';
import type { Capture, CaptureRecorder } from '../ble/capture';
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

/**
 * The full trainer log (every Bluetooth message) of the most recent ride. Only one is kept:
 * each new ride replaces it, so storage doesn't grow with the history.
 */
export interface SavedCapture {
  rideId: string;
  capture: Capture;
}

export interface RideStore {
  put(r: RideRecord): Promise<void>;
  get(id: string): Promise<RideRecord | undefined>;
  all(): Promise<RideRecord[]>;
  /** Deletes the ride, and the saved capture too if it belongs to that ride. */
  delete(id: string): Promise<void>;
  putLastCapture(c: SavedCapture): Promise<void>;
  lastCapture(): Promise<SavedCapture | undefined>;
  /** Which ride the saved capture belongs to, without loading the (multi-MB) capture itself. */
  lastCaptureRideId(): Promise<string | undefined>;
}

/** An in-progress ride not saved for this long was cut off (tab closed, crash, power loss). */
export const INTERRUPTED_AFTER_MS = 60_000;
export const AUTOSAVE_MS = 5000;
/** The capture is much bigger than the samples, so it's saved less often. */
export const CAPTURE_SAVE_MS = 30_000;
const LAST_CAPTURE_KEY = 'last';
/** The saved capture's ride id, stored next to it so reading it doesn't load the capture. */
const LAST_CAPTURE_RIDE_KEY = 'lastRideId';
export const BLOCKED_MESSAGE = 'Another OpenCycle tab is open with an older version. Close it, then reload this page.';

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
  // One sample per second ridden. (Not last tS - first tS: tS is the workout position, which skips jump forward.)
  const durationS = samples.length;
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
  private cap?: string;
  async put(r: RideRecord) { this.m.set(r.id, JSON.stringify(r)); }
  async get(id: string) { const v = this.m.get(id); return v ? (JSON.parse(v) as RideRecord) : undefined; }
  async all() { return [...this.m.values()].map((v) => JSON.parse(v) as RideRecord); }
  private capRideId?: string;
  async delete(id: string) {
    this.m.delete(id);
    if (this.capRideId === id) { this.cap = undefined; this.capRideId = undefined; }
  }
  async putLastCapture(c: SavedCapture) { this.cap = JSON.stringify(c); this.capRideId = c.rideId; }
  async lastCaptureRideId() { return this.capRideId; }
  async lastCapture() { return this.cap ? (JSON.parse(this.cap) as SavedCapture) : undefined; }
}

export class IdbRideStore implements RideStore {
  private db?: Promise<IDBDatabase>;
  /** Simulator rides use their own database so they never mix with real rides. */
  constructor(private readonly dbName = 'opencycle') {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      const req = indexedDB.open(this.dbName, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('rides')) db.createObjectStore('rides', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('captures')) db.createObjectStore('captures');
      };
      // Another tab running an older OpenCycle holds the database open, so the upgrade waits for
      // it. Fail now with a clear message instead of hanging every save.
      req.onblocked = () => {
        settled = true;
        reject(new Error(BLOCKED_MESSAGE));
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) { db.close(); return; } // the other tab closed after we gave up; open again next time
        settled = true;
        // A newer version in another tab wants to upgrade: step aside instead of blocking it.
        db.onversionchange = () => { db.close(); this.db = undefined; };
        resolve(db);
      };
      req.onerror = () => { settled = true; reject(req.error); };
    });
    // Don't cache a failure: the next call tries again (e.g. once the other tab is closed).
    this.db.catch(() => { this.db = undefined; });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>, store = 'rides'): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = op(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? req.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  async put(r: RideRecord) { await this.run('readwrite', (s) => s.put(r)); }
  get(id: string) { return this.run('readonly', (s) => s.get(id) as IDBRequest<RideRecord | undefined>); }
  all() { return this.run('readonly', (s) => s.getAll() as IDBRequest<RideRecord[]>); }
  async delete(id: string) {
    await this.run('readwrite', (s) => s.delete(id));
    if ((await this.lastCaptureRideId()) === id) {
      await this.run('readwrite', (s) => { s.delete(LAST_CAPTURE_RIDE_KEY); return s.delete(LAST_CAPTURE_KEY); }, 'captures');
    }
  }
  /** Both keys in one transaction, so the id always matches the capture. */
  async putLastCapture(c: SavedCapture) {
    await this.run('readwrite', (s) => { s.put(c, LAST_CAPTURE_KEY); return s.put(c.rideId, LAST_CAPTURE_RIDE_KEY); }, 'captures');
  }
  lastCapture() { return this.run('readonly', (s) => s.get(LAST_CAPTURE_KEY) as IDBRequest<SavedCapture | undefined>, 'captures'); }
  async lastCaptureRideId() {
    const id = await this.run('readonly', (s) => s.get(LAST_CAPTURE_RIDE_KEY) as IDBRequest<string | undefined>, 'captures');
    // Captures saved before the id had its own key: read it the slow way (once; the next ride writes the key).
    return id ?? (await this.lastCapture())?.rideId;
  }
}

let defaultStore: RideStore | undefined;
export function getRideStore(): RideStore {
  defaultStore ??= typeof indexedDB === 'undefined' ? new MemoryRideStore() : new IdbRideStore(isSimMode() ? 'opencycle-sim' : 'opencycle');
  return defaultStore;
}

const TERMINAL: RecordStatus[] = ['finished', 'ended', 'failed'];

/** Saves a ride as it happens: every AUTOSAVE_MS while riding, and at once when it ends. */
export class RideAutosaver {
  private lastSave = 0;
  private lastCaptureSave = 0;
  private lastStatus?: string;
  private saving: Promise<void> = Promise.resolve();
  readonly record: RideRecord;
  /** Set when a save fails (e.g. storage full); the UI shows it. */
  error?: string;
  /** Set when the ride saved but its trainer log didn't (it's much bigger). */
  captureError?: string;

  constructor(
    private readonly store: RideStore,
    init: Omit<RideRecord, 'id' | 'startedAt' | 'updatedAt' | 'status' | 'samples'>,
    /** The ride's trainer log; saved as the store's one "last capture", replacing the previous ride's. */
    private readonly capture?: CaptureRecorder,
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
    const withCapture = this.capture && (status !== 'in-progress' || this.lastSave - this.lastCaptureSave >= CAPTURE_SAVE_MS);
    let cap: SavedCapture | undefined;
    if (withCapture) {
      this.lastCaptureSave = this.lastSave;
      const c = this.capture!.capture;
      cap = { rideId: rec.id, capture: { ...c, events: c.events.slice() } };
    }
    this.saving = this.saving
      .then(() => this.store.put(rec))
      .then(
        async () => {
          this.error = undefined;
          if (!cap) return;
          await this.store.putLastCapture(cap).then(
            () => { this.captureError = undefined; },
            (e) => { this.captureError = `The ride is saved, but its trainer log could not be: ${String(e)}`; },
          );
        },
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
