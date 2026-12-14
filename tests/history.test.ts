import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHeartRateMeasurement } from '../src/protocols/hrs';
import { HeartRateMonitor } from '../src/trainer/heartRate';
import { SimHeartRateStrap } from '../src/ble/simHr';
import { SimTransport } from '../src/ble/sim';
import { SVC } from '../src/protocols/uuids';
import { TrainerSession } from '../src/trainer/session';
import { WorkoutPlayer, type RideSample } from '../src/ride/player';
import { CaptureRecorder, recordDevice } from '../src/ble/capture';
import { AUTOSAVE_MS, CAPTURE_SAVE_MS, INTERRUPTED_AFTER_MS, MemoryRideStore, RideAutosaver, effectiveStatus, rideStats } from '../src/ride/store';
import { cueDue } from '../src/ride/sounds';
import { encodeRideFit, fitCrc, FIT_EPOCH_OFFSET_S } from '../src/export/fit';
import { BUILTIN_WORKOUTS } from '../src/workout/builtin';
import { dv } from '../src/util/bytes';
import { advance, runningSim, useFakeClock } from './helpers';

describe('heart rate measurement', () => {
  it('parses uint8 and uint16 formats, contact and RR intervals', () => {
    expect(parseHeartRateMeasurement(dv([0x06, 72]))).toEqual({ bpm: 72, contact: true, rrMs: [] });
    expect(parseHeartRateMeasurement(dv([0x04, 72]))).toMatchObject({ contact: false });
    expect(parseHeartRateMeasurement(dv([0x00, 72])).contact).toBeUndefined();
    expect(parseHeartRateMeasurement(dv([0x11, 0x2c, 0x01, 0x00, 0x04]))).toEqual({ bpm: 300, contact: undefined, rrMs: [1000] });
  });
});

describe('HeartRateMonitor', () => {
  beforeEach(useFakeClock);
  afterEach(() => vi.useRealTimers());

  it('streams bpm, goes stale when quiet, and reconnects after a drop', async () => {
    const sim = runningSim();
    sim.targetW = 150;
    const strap = new SimHeartRateStrap(sim);
    const hr = new HeartRateMonitor(strap);
    await hr.open();
    await advance(30_000);
    expect(hr.current()).toBeGreaterThan(90);
    const realConnect = strap.connect.bind(strap);
    strap.connect = async () => { throw new Error('NetworkError: out of range'); };
    strap.drop();
    expect(hr.state).toBe('reconnecting');
    await advance(6000);
    expect(hr.current()).toBeUndefined(); // stale: no reading for > 5 s
    strap.connect = realConnect; // back in range
    await advance(5000);
    expect(hr.state).toBe('ready');
    await advance(2000);
    expect(hr.current()).toBeGreaterThan(90);
    await hr.close();
    sim.stop();
  });

  it('the simulator hands out the strap only when asked for heart rate', async () => {
    const t = new SimTransport({}, false);
    expect(await t.requestDevice({ optionalServices: [], services: [SVC.heartRate] })).toBe(t.hr);
    expect(await t.requestDevice({ optionalServices: [] })).toBe(t.trainer);
  });
});

describe('ride history', () => {
  beforeEach(useFakeClock);
  afterEach(() => vi.useRealTimers());

  it('autosaves while riding and stores the final summary', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    const strap = new SimHeartRateStrap(sim);
    const hr = new HeartRateMonitor(strap);
    await hr.open();
    const store = new MemoryRideStore();
    const w = BUILTIN_WORKOUTS[0];
    const player = new WorkoutPlayer(session, w, { ftpW: 200 });
    player.setHeartRateSource(() => hr.current());
    const saver = new RideAutosaver(store, { workout: w, ftpW: 200, trainer: 'SIM H3' });
    saver.attach(player);
    const done = player.run();

    await advance(4000);
    expect(await store.all()).toEqual([]); // nothing ridden yet, nothing saved
    await advance(60_000);
    let [rec] = await store.all();
    expect(rec.status).toBe('in-progress');
    expect(rec.samples.length).toBeGreaterThan(50);
    expect(rec.samples.at(-1)!.heartRateBpm).toBeGreaterThan(70);
    const n = rec.samples.length;
    await advance(AUTOSAVE_MS + 500);
    [rec] = await store.all();
    expect(rec.samples.length).toBeGreaterThan(n);

    player.end();
    await advance(500);
    const s = await done;
    await saver.finish(s);
    [rec] = await store.all();
    expect(rec.status).toBe('ended');
    expect(rec.summary?.avgHeartRate).toBeGreaterThan(70);
    expect(rec.summary).not.toHaveProperty('samples');
    expect(rec.samples.length).toBe(s.samples.length);
    await hr.close();
    await session.close();
    sim.stop();
  });

  it('marks a ride that stopped saving as interrupted, and computes its stats', () => {
    const now = Date.now();
    const samples: RideSample[] = Array.from({ length: 120 }, (_, i) => ({ tS: i, at: now + i * 1000, seg: 0, powerW: 150, cadenceRpm: 90, heartRateBpm: 130 }));
    const rec = { id: 'r', startedAt: '', updatedAt: now - INTERRUPTED_AFTER_MS - 1, status: 'in-progress' as const, workout: BUILTIN_WORKOUTS[0], ftpW: 200, samples };
    expect(effectiveStatus(rec, now)).toBe('interrupted');
    expect(effectiveStatus({ ...rec, updatedAt: now }, now)).toBe('in-progress');
    expect(rideStats(samples)).toEqual({ durationS: 120, avgPowerW: 150, maxPowerW: 150, avgCadence: 90, avgHeartRate: 130, maxHeartRate: 130, workKj: 18 });
    // A skip jumps the workout position (tS) forward; the duration is the time ridden, not the span of tS.
    const skipped = samples.map((s, i) => (i < 60 ? s : { ...s, tS: s.tS + 540 }));
    expect(rideStats(skipped).durationS).toBe(120);
  });

  it('keeps the trainer log of the latest ride only, saved during the ride and in full at the end', async () => {
    const store = new MemoryRideStore();
    const ride = async (minutes: number) => {
      const sim = runningSim();
      const rec = new CaptureRecorder('ride', 'sim');
      const session = new TrainerSession(recordDevice(sim, rec));
      await session.open();
      const w = BUILTIN_WORKOUTS[0];
      const player = new WorkoutPlayer(session, w, { ftpW: 200 }, rec);
      const saver = new RideAutosaver(store, { workout: w, ftpW: 200 }, rec);
      saver.attach(player);
      const done = player.run();
      await advance(10_000);
      const first = await store.lastCapture();
      expect(first?.rideId).toBe(saver.record.id); // saved with the first autosave, so a crash keeps it
      const n = first!.capture.events.length;
      await advance(AUTOSAVE_MS + 500);
      expect((await store.lastCapture())!.capture.events.length).toBe(n); // not rewritten every 5 s
      await advance(minutes * 60_000);
      expect((await store.lastCapture())!.capture.events.length).toBeGreaterThan(n);
      player.end();
      await advance(500);
      await saver.finish(await done);
      expect((await store.lastCapture())!.capture.events.length).toBe(rec.capture.events.length);
      await session.close();
      sim.stop();
      return saver.record.id;
    };
    expect(CAPTURE_SAVE_MS).toBeGreaterThan(AUTOSAVE_MS);
    const a = await ride(1);
    const b = await ride(1);
    expect((await store.lastCapture())!.rideId).toBe(b); // the new ride replaced the old log
    expect(await store.lastCaptureRideId()).toBe(b);
    await store.delete(a);
    expect((await store.lastCapture())!.rideId).toBe(b);
    await store.delete(b);
    expect(await store.lastCapture()).toBeUndefined();
    expect(await store.lastCaptureRideId()).toBeUndefined();
    expect(a).not.toBe(b);
  });

  it('a trainer log that fails to save does not count as a failed ride save', async () => {
    const store = new MemoryRideStore();
    store.putLastCapture = () => Promise.reject(new Error('QuotaExceededError'));
    const rec = new CaptureRecorder('ride', 'sim');
    rec.log('hello');
    const saver = new RideAutosaver(store, { workout: BUILTIN_WORKOUTS[0], ftpW: 200 }, rec);
    const samples: RideSample[] = [{ tS: 0, at: Date.now(), seg: 0, powerW: 100 }];
    await saver.save(samples);
    expect(saver.error).toBeUndefined();
    expect(saver.captureError).toMatch(/ride is saved.*QuotaExceededError/);
    expect((await store.all()).length).toBe(1);
  });

  it('does not keep rides with no samples', async () => {
    const store = new MemoryRideStore();
    const saver = new RideAutosaver(store, { workout: BUILTIN_WORKOUTS[0], ftpW: 200 });
    await saver.finish({ samples: [] } as never);
    expect(await store.all()).toEqual([]);
  });
});

describe('interval sounds', () => {
  it('ticks at 3, 2 and 1 s before a change, never in the last segment', () => {
    expect(cueDue(3.2, 2.95, true)).toBe('tick');
    expect(cueDue(2.1, 1.9, true)).toBe('tick');
    expect(cueDue(1.05, 0.8, true)).toBe('tick');
    expect(cueDue(4.0, 3.5, true)).toBeUndefined();
    expect(cueDue(3.2, 2.95, false)).toBeUndefined();
    expect(cueDue(undefined, 2.5, true)).toBeUndefined();
    expect(cueDue(1, 59, true)).toBeUndefined(); // new segment
  });
});

/** Minimal FIT reader for tests: normal headers, little-endian, unsigned fields. */
function readFit(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const headerSize = b[0];
  const dataSize = v.getUint32(4, true);
  expect(String.fromCharCode(...b.slice(8, 12))).toBe('.FIT');
  expect(v.getUint16(12, true)).toBe(fitCrc(b, 0, 12));
  expect(b.length).toBe(headerSize + dataSize + 2);
  expect(fitCrc(b, 0, b.length)).toBe(0); // CRC over data + trailing CRC is zero
  const defs = new Map<number, { global: number; fields: [number, number][] }>();
  const msgs: { global: number; f: Record<number, number> }[] = [];
  let o = headerSize;
  while (o < headerSize + dataSize) {
    const h = b[o++];
    const local = h & 0x0f;
    if (h & 0x40) {
      const global = v.getUint16(o + 2, true);
      const n = b[o + 4];
      const fields: [number, number][] = [];
      for (let i = 0; i < n; i++) fields.push([b[o + 5 + i * 3], b[o + 6 + i * 3]]);
      defs.set(local, { global, fields });
      o += 5 + n * 3;
    } else {
      const d = defs.get(local)!;
      const f: Record<number, number> = {};
      for (const [num, size] of d.fields) {
        f[num] = size === 1 ? b[o] : size === 2 ? v.getUint16(o, true) : v.getUint32(o, true);
        o += size;
      }
      msgs.push({ global: d.global, f });
    }
  }
  return msgs;
}

describe('FIT export', () => {
  const start = Date.UTC(2026, 11, 12, 23, 0, 0);
  const samples: RideSample[] = [];
  for (let i = 0; i < 600; i++) {
    samples.push({
      tS: i, at: start + i * 1000 + (i >= 300 ? 120_000 : 0), seg: i < 200 ? 0 : i < 400 ? 1 : 2,
      powerW: 100 + (i % 50), cadenceRpm: 85, heartRateBpm: i % 97 === 0 ? undefined : 120,
    });
  }
  const msgs = readFit(encodeRideFit(samples, { utcOffsetMin: -360 }));
  const of = (g: number) => msgs.filter((m) => m.global === g);

  it('writes one record per sample with FIT timestamps and blank missing HR', () => {
    const recs = of(20);
    expect(recs).toHaveLength(600);
    expect(recs[0].f[253]).toBe(start / 1000 - FIT_EPOCH_OFFSET_S);
    expect(recs[1].f).toMatchObject({ 7: 101, 4: 85, 3: 120 });
    expect(recs[0].f[3]).toBe(0xff); // invalid = not recorded
  });

  it('stops the timer around a pause and counts only riding time', () => {
    const ev = of(21).map((m) => m.f[1]);
    expect(ev).toEqual([0, 4, 0, 4]); // start, stop_all, start, stop_all
    const [session] = of(18);
    expect(session.f[7]).toBe(720_000); // elapsed ms
    expect(session.f[8]).toBe(600_000); // timer ms
    expect(session.f[5]).toBe(2); // cycling
    expect(session.f[6]).toBe(6); // indoor cycling
    expect(session.f[26]).toBe(3); // laps
  });

  it('writes a lap per workout segment and a closing activity', () => {
    expect(of(19).map((l) => l.f[8])).toEqual([200_000, 200_000, 200_000]);
    const [act] = of(34);
    expect(act.f[1]).toBe(1);
    expect(act.f[5] - act.f[253]).toBe(-360 * 60);
    expect(msgs[0].global).toBe(0); // file_id first
  });

  it('refuses an empty ride', () => {
    expect(() => encodeRideFit([])).toThrow(/no samples/);
  });
});
