/**
 * Merges the trainer's two data streams. Power comes from Cycling Power Measurement when the
 * trainer has it (the H3 does), else from FTMS Indoor Bike Data. Cadence comes from Indoor Bike
 * Data when it carries a cadence field, else from CPS crank revolutions. Speed is FTMS only.
 * A reading is emitted for every power-source notification (~1 Hz on the H3).
 */
import type { GattCharacteristic, Unsubscribe } from '../ble/transport';
import { CHR } from '../protocols/uuids';
import { CrankCadence, parseCyclingPowerMeasurement } from '../protocols/cps';
import { parseIndoorBikeData } from '../protocols/ftms';
import type { Reading } from './types';

export const STALE_MS = 3000;

interface Field { v: number; at: number }

export class Telemetry {
  private unsubs: Unsubscribe[] = [];
  private listeners = new Set<(r: Reading) => void>();
  private crank = new CrankCadence();
  private power?: Field;
  private cadence?: Field;
  private speed?: Field;
  private powerFromCps = false;
  private cadenceFromIbd = false;
  readonly counts = { cps: 0, ibd: 0 };

  async attach(chars: GattCharacteristic[]): Promise<void> {
    await this.detach();
    this.crank = new CrankCadence();
    const cps = chars.find((c) => c.uuid === CHR.cpMeasurement);
    const ibd = chars.find((c) => c.uuid === CHR.indoorBikeData);
    this.powerFromCps = !!cps;
    if (cps) this.unsubs.push(await cps.subscribe((v) => this.onCps(v)));
    if (ibd) this.unsubs.push(await ibd.subscribe((v) => this.onIbd(v)));
  }

  async detach(): Promise<void> {
    const u = this.unsubs;
    this.unsubs = [];
    for (const f of u) await f().catch(() => undefined);
  }

  onReading(cb: (r: Reading) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Latest values, with anything older than STALE_MS dropped. */
  current(now = performance.now()): Reading {
    const fresh = (f?: Field) => (f && now - f.at <= STALE_MS ? f.v : undefined);
    return { t: now, powerW: fresh(this.power), cadenceRpm: fresh(this.cadence), speedKmh: fresh(this.speed) };
  }

  /** Where each value comes from, for the capture summary. */
  sources() {
    return { power: this.powerFromCps ? 'cps' : 'ftms', cadence: this.cadenceFromIbd ? 'ftms' : 'cps-crank' };
  }

  private onCps(v: DataView) {
    const now = performance.now();
    this.counts.cps++;
    let m;
    try { m = parseCyclingPowerMeasurement(v); } catch { return; }
    this.power = { v: m.powerW, at: now };
    if (!this.cadenceFromIbd && m.crankRevs !== undefined && m.crankEventTime !== undefined) {
      const c = this.crank.update(m.crankRevs, m.crankEventTime, now);
      if (c !== undefined) this.cadence = { v: Math.round(c), at: now };
    }
    this.emit(now);
  }

  private onIbd(v: DataView) {
    const now = performance.now();
    this.counts.ibd++;
    let d;
    try { d = parseIndoorBikeData(v); } catch { return; }
    if (d.cadenceRpm !== undefined) {
      this.cadenceFromIbd = true;
      this.cadence = { v: d.cadenceRpm, at: now };
    }
    if (d.speedKmh !== undefined) this.speed = { v: d.speedKmh, at: now };
    if (!this.powerFromCps && d.powerW !== undefined) {
      this.power = { v: d.powerW, at: now };
      this.emit(now);
    }
  }

  private emit(now: number) {
    const r = this.current(now);
    for (const l of this.listeners) l(r);
  }
}
