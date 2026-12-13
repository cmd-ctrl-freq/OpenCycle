import { describe, expect, it } from 'vitest';
import { CrankCadence, encodeCyclingPowerMeasurement, parseCyclingPowerMeasurement } from '../src/protocols/cps';
import { dv, fromHex } from '../src/util/bytes';

describe('Cycling Power Measurement', () => {
  it('parses power only', () => {
    expect(parseCyclingPowerMeasurement(dv(fromHex('00 00 c8 00')))).toEqual({ flags: 0, powerW: 200 });
  });

  it('parses wheel + crank data after balance and torque fields', () => {
    // flags: bit0 balance, bit2 torque, bit4 wheel, bit5 crank = 0x35
    const hex = '35 00 96 00 32 10 00 0a 00 00 00 00 08 05 00 00 04';
    const m = parseCyclingPowerMeasurement(dv(fromHex(hex)));
    expect(m).toMatchObject({ powerW: 150, wheelRevs: 10, wheelEventTime: 0x0800, crankRevs: 5, crankEventTime: 0x0400 });
  });

  it('tolerates truncated optional fields (seen with odd flag sets)', () => {
    // Flags claim wheel data but payload stops after power.
    expect(parseCyclingPowerMeasurement(dv(fromHex('10 00 64 00')))).toEqual({ flags: 0x10, powerW: 100 });
  });

  it('round-trips the sim encoder', () => {
    const m = parseCyclingPowerMeasurement(dv(encodeCyclingPowerMeasurement({ powerW: 180, crankRevs: 77, crankEventTime: 4096 })));
    expect(m).toMatchObject({ powerW: 180, crankRevs: 77, crankEventTime: 4096 });
  });
});

describe('CrankCadence', () => {
  it('computes cadence and handles uint16 rollover', () => {
    const c = new CrankCadence();
    expect(c.update(0xfffe, 0xff00, 0)).toBeUndefined();
    // +2 revs in 1 s (1024 ticks), across the rollover of both counters
    const rpm = c.update(0x0000, (0xff00 + 1024) & 0xffff, 1000);
    expect(rpm).toBeCloseTo(120, 5);
  });

  it('decays to zero when idle', () => {
    const c = new CrankCadence(3000);
    c.update(10, 0, 0);
    c.update(11, 683, 1000); // ~90 rpm
    expect(c.update(11, 683, 2000)).toBeGreaterThan(80);
    expect(c.update(11, 683, 5000)).toBe(0);
  });

  it('ignores the wrapped event time after a stop of 64 s or more', () => {
    const c = new CrankCadence(3000);
    c.update(10, 0, 0);
    c.update(11, 683, 1000); // ~90 rpm
    // 70 s later: true gap 70 s = 71680 ticks, which wraps to 6144 → would read as ~10 rpm per rev,
    // and a short wrapped gap gives a spike. Either way the first event after the stop is not a reading.
    const t = (683 + 70 * 1024 + 100) & 0xffff;
    expect(c.update(12, t, 71_000)).toBe(0);
    expect(c.update(13, (t + 683) & 0xffff, 72_000)).toBeCloseTo(90, 0);
  });

  it('drops impossible readings', () => {
    const c = new CrankCadence(3000);
    c.update(10, 0, 0);
    expect(c.update(20, 1024, 1000)).toBe(0); // 10 revs in 1 s = 600 rpm
    expect(c.update(21, 1024 + 683, 2000)).toBeCloseTo(90, 0);
  });
});
