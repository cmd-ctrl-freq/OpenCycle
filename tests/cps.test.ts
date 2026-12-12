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
});
