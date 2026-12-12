/**
 * FIT activity export (Garmin FIT protocol 1.0, written from the public FIT SDK profile).
 * Produces file_id, timer events, 1 Hz records (power, cadence, heart rate), one lap per
 * workout segment, a session marked as indoor cycling, and an activity message. Strava,
 * Garmin Connect and intervals.icu accept this set.
 */
import type { RideSample } from '../ride/player';

/** Seconds between the Unix epoch and the FIT epoch (1989-12-31T00:00:00Z). */
export const FIT_EPOCH_OFFSET_S = 631_065_600;
export const fitTime = (epochMs: number) => Math.floor(epochMs / 1000) - FIT_EPOCH_OFFSET_S;

const BASE = {
  enum: { id: 0x00, size: 1, invalid: 0xff },
  uint8: { id: 0x02, size: 1, invalid: 0xff },
  uint16: { id: 0x84, size: 2, invalid: 0xffff },
  uint32: { id: 0x86, size: 4, invalid: 0xffffffff },
  uint32z: { id: 0x8c, size: 4, invalid: 0 },
} as const;
type Base = keyof typeof BASE;

interface MsgDef {
  local: number;
  global: number;
  fields: [num: number, type: Base][];
}

const MESG = {
  fileId: { local: 0, global: 0, fields: [[0, 'enum'], [1, 'uint16'], [2, 'uint16'], [3, 'uint32z'], [4, 'uint32']] },
  event: { local: 1, global: 21, fields: [[253, 'uint32'], [0, 'enum'], [1, 'enum']] },
  record: { local: 2, global: 20, fields: [[253, 'uint32'], [7, 'uint16'], [4, 'uint8'], [3, 'uint8']] },
  lap: {
    local: 3, global: 19,
    fields: [[253, 'uint32'], [0, 'enum'], [1, 'enum'], [2, 'uint32'], [7, 'uint32'], [8, 'uint32'], [15, 'uint8'], [16, 'uint8'],
      [17, 'uint8'], [18, 'uint8'], [19, 'uint16'], [20, 'uint16'], [24, 'enum'], [25, 'enum']],
  },
  session: {
    local: 4, global: 18,
    fields: [[253, 'uint32'], [0, 'enum'], [1, 'enum'], [2, 'uint32'], [5, 'enum'], [6, 'enum'], [7, 'uint32'], [8, 'uint32'],
      [11, 'uint16'], [16, 'uint8'], [17, 'uint8'], [18, 'uint8'], [19, 'uint8'], [20, 'uint16'], [21, 'uint16'], [25, 'uint16'], [26, 'uint16']],
  },
  activity: { local: 5, global: 34, fields: [[253, 'uint32'], [0, 'uint32'], [1, 'uint16'], [2, 'enum'], [3, 'enum'], [4, 'enum'], [5, 'uint32']] },
} satisfies Record<string, MsgDef>;

// Profile enum values used below.
const FILE_ACTIVITY = 4;
const MANUFACTURER_DEVELOPMENT = 255;
const EVENT_TIMER = 0, EVENT_LAP = 9, EVENT_SESSION = 8, EVENT_ACTIVITY = 26;
const EVENT_TYPE_START = 0, EVENT_TYPE_STOP = 1, EVENT_TYPE_STOP_ALL = 4;
const SPORT_CYCLING = 2, SUB_SPORT_INDOOR_CYCLING = 6, LAP_TRIGGER_TIME = 1, ACTIVITY_MANUAL = 0;

const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

export function fitCrc(bytes: ArrayLike<number>, start = 0, end = bytes.length, crc = 0): number {
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    let t = CRC_TABLE[crc & 0xf];
    crc = ((crc >> 4) & 0x0fff) ^ t ^ CRC_TABLE[b & 0xf];
    t = CRC_TABLE[crc & 0xf];
    crc = ((crc >> 4) & 0x0fff) ^ t ^ CRC_TABLE[(b >> 4) & 0xf];
  }
  return crc;
}

class FitWriter {
  private out: number[] = [];
  private defined = new Set<number>();

  private int(v: number, size: number) {
    for (let i = 0; i < size; i++) this.out.push((v >>> (8 * i)) & 0xff);
  }

  write(def: MsgDef, values: (number | undefined)[]) {
    if (!this.defined.has(def.local)) {
      this.defined.add(def.local);
      this.out.push(0x40 | def.local, 0, 0); // definition header, reserved, little-endian
      this.int(def.global, 2);
      this.out.push(def.fields.length);
      for (const [num, type] of def.fields) this.out.push(num, BASE[type].size, BASE[type].id);
    }
    this.out.push(def.local);
    def.fields.forEach(([, type], i) => {
      const t = BASE[type];
      const v = values[i];
      const max = t.size === 4 ? 0xffffffff : (1 << (8 * t.size)) - 1;
      const ok = v !== undefined && Number.isFinite(v) && v >= 0 && Math.round(v) < max;
      this.int(ok ? Math.round(v!) : t.invalid, t.size);
    });
  }

  bytes(): Uint8Array {
    const header = [14, 0x10, ...le(2140, 2), ...le(this.out.length, 4), 0x2e, 0x46, 0x49, 0x54];
    header.push(...le(fitCrc(header), 2));
    const all = [...header, ...this.out];
    all.push(...le(fitCrc(all), 2));
    return Uint8Array.from(all);
  }
}

function le(v: number, size: number): number[] {
  const r: number[] = [];
  for (let i = 0; i < size; i++) r.push((v >>> (8 * i)) & 0xff);
  return r;
}

/** Gaps longer than this between samples count as paused time (timer stopped). */
export const PAUSE_GAP_MS = 5000;

interface Stats { avgP?: number; maxP?: number; avgC?: number; maxC?: number; avgH?: number; maxH?: number }

function stats(ss: RideSample[]): Stats {
  const pick = (f: (s: RideSample) => number | undefined) => ss.map(f).filter((x): x is number => x !== undefined);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
  const max = (xs: number[]) => (xs.length ? Math.max(...xs) : undefined);
  const p = pick((s) => s.powerW);
  const c = pick((s) => (s.cadenceRpm ? s.cadenceRpm : undefined));
  const h = pick((s) => s.heartRateBpm);
  return { avgP: avg(p), maxP: max(p), avgC: avg(c), maxC: max(c), avgH: avg(h), maxH: max(h) };
}

/** Riding time in seconds: sample spacing, not counting pauses. */
function timerSeconds(ss: RideSample[]): number {
  let t = ss.length ? 1 : 0;
  for (let i = 1; i < ss.length; i++) {
    const gap = ss[i].at - ss[i - 1].at;
    t += gap <= PAUSE_GAP_MS ? gap / 1000 : 1; // after a pause, the new sample is its own second
  }
  return t;
}

export interface FitOptions {
  /** Minutes east of UTC for local_timestamp; defaults to this machine's zone. */
  utcOffsetMin?: number;
}

export function encodeRideFit(samples: RideSample[], opts: FitOptions = {}): Uint8Array {
  const ss = samples.filter((s) => Number.isFinite(s.at));
  if (!ss.length) throw new Error('This ride has no samples to export.');
  const w = new FitWriter();
  const first = ss[0];
  const last = ss[ss.length - 1];
  const t0 = fitTime(first.at);
  const tEnd = fitTime(last.at);

  w.write(MESG.fileId, [FILE_ACTIVITY, MANUFACTURER_DEVELOPMENT, 0, 1, t0]);
  w.write(MESG.event, [t0, EVENT_TIMER, EVENT_TYPE_START]);

  for (let i = 0; i < ss.length; i++) {
    const s = ss[i];
    if (i > 0 && s.at - ss[i - 1].at > PAUSE_GAP_MS) {
      w.write(MESG.event, [fitTime(ss[i - 1].at), EVENT_TIMER, EVENT_TYPE_STOP_ALL]);
      w.write(MESG.event, [fitTime(s.at), EVENT_TIMER, EVENT_TYPE_START]);
    }
    w.write(MESG.record, [fitTime(s.at), s.powerW, s.cadenceRpm, s.heartRateBpm]);
  }
  w.write(MESG.event, [tEnd, EVENT_TIMER, EVENT_TYPE_STOP_ALL]);

  // One lap per contiguous run of the same workout segment.
  const laps: RideSample[][] = [];
  for (const s of ss) {
    const cur = laps[laps.length - 1];
    if (cur && cur[cur.length - 1].seg === s.seg) cur.push(s);
    else laps.push([s]);
  }
  for (const lap of laps) {
    const st = stats(lap);
    const lapEnd = lap[lap.length - 1].at;
    w.write(MESG.lap, [
      fitTime(lapEnd), EVENT_LAP, EVENT_TYPE_STOP, fitTime(lap[0].at),
      (lapEnd - lap[0].at + 1000), timerSeconds(lap) * 1000,
      st.avgH, st.maxH, st.avgC, st.maxC, st.avgP, st.maxP, LAP_TRIGGER_TIME, SPORT_CYCLING,
    ]);
  }

  const st = stats(ss);
  const timerS = timerSeconds(ss);
  const elapsedMs = last.at - first.at + 1000;
  const kj = ss.reduce((a, s) => a + (s.powerW ?? 0), 0) / 1000;
  w.write(MESG.session, [
    tEnd, EVENT_SESSION, EVENT_TYPE_STOP, t0, SPORT_CYCLING, SUB_SPORT_INDOOR_CYCLING,
    elapsedMs, timerS * 1000, Math.round(kj), // ~1 kcal per kJ of work at typical cycling efficiency
    st.avgH, st.maxH, st.avgC, st.maxC, st.avgP, st.maxP, 0, laps.length,
  ]);
  const offsetMin = opts.utcOffsetMin ?? -new Date(last.at).getTimezoneOffset();
  w.write(MESG.activity, [tEnd, timerS * 1000, 1, ACTIVITY_MANUAL, EVENT_ACTIVITY, EVENT_TYPE_STOP, tEnd + offsetMin * 60]);
  return w.bytes();
}
