/** Cycling Power Service codecs (Bluetooth SIG CPS 1.1). */

export interface CyclingPowerMeasurement {
  powerW: number;
  wheelRevs?: number;
  /** Last wheel event time in 1/2048 s. */
  wheelEventTime?: number;
  crankRevs?: number;
  /** Last crank event time in 1/1024 s. */
  crankEventTime?: number;
  flags: number;
}

/** Parse Cycling Power Measurement (0x2A63). */
export function parseCyclingPowerMeasurement(v: DataView): CyclingPowerMeasurement {
  const flags = v.getUint16(0, true);
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  const out: CyclingPowerMeasurement = { flags, powerW: v.getInt16(2, true) };
  let o = 4;
  if (has(0)) o += 1; // pedal power balance
  if (has(2)) o += 2; // accumulated torque
  if (has(4) && o + 6 <= v.byteLength) {
    out.wheelRevs = v.getUint32(o, true);
    out.wheelEventTime = v.getUint16(o + 4, true);
    o += 6;
  }
  if (has(5) && o + 4 <= v.byteLength) {
    out.crankRevs = v.getUint16(o, true);
    out.crankEventTime = v.getUint16(o + 2, true);
    o += 4;
  }
  return out;
}

export function encodeCyclingPowerMeasurement(m: { powerW: number; crankRevs: number; crankEventTime: number }): Uint8Array {
  const b = new Uint8Array(8);
  const v = new DataView(b.buffer);
  v.setUint16(0, 1 << 5, true);
  v.setInt16(2, Math.round(m.powerW), true);
  v.setUint16(4, m.crankRevs & 0xffff, true);
  v.setUint16(6, m.crankEventTime & 0xffff, true);
  return b;
}

/**
 * Derives cadence from successive crank revolution events, handling uint16 rollover.
 * Returns undefined until two distinct events have been seen; reports 0 after the
 * crank has been idle for `idleMs`.
 */
/** A little under the 64 s wrap of the 1/1024 s event clock. */
const MAX_CRANK_GAP_MS = 60_000;
const MAX_PLAUSIBLE_RPM = 250;

export class CrankCadence {
  private lastRevs?: number;
  private lastTime?: number;
  private lastChangeAt = 0;
  private cadence = 0;

  constructor(private readonly idleMs = 3000) {}

  update(revs: number, eventTime: number, nowMs: number): number | undefined {
    if (this.lastRevs === undefined || this.lastTime === undefined) {
      this.lastRevs = revs;
      this.lastTime = eventTime;
      this.lastChangeAt = nowMs;
      return undefined;
    }
    const dRevs = (revs - this.lastRevs + 0x10000) & 0xffff;
    const dTime = (eventTime - this.lastTime + 0x10000) & 0xffff;
    if (dRevs > 0 && dTime > 0) {
      // The event clock wraps every 64 s. After a longer stop the wrapped difference is meaningless
      // (it gave one ~600 rpm reading), so start again from this event; likewise for any reading no
      // rider can turn.
      const rpm = (dRevs / (dTime / 1024)) * 60;
      const stale = nowMs - this.lastChangeAt >= MAX_CRANK_GAP_MS || rpm > MAX_PLAUSIBLE_RPM;
      this.cadence = stale ? 0 : rpm;
      this.lastRevs = revs;
      this.lastTime = eventTime;
      this.lastChangeAt = nowMs;
    } else if (nowMs - this.lastChangeAt > this.idleMs) {
      this.cadence = 0;
    }
    return this.cadence;
  }
}
