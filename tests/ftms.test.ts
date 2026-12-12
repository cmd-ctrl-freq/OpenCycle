import { describe, expect, it } from 'vitest';
import {
  describeMachineStatus, encodeIndoorBikeData, ftmsCommand, parseFtmsFeature, parseFtmsResponse,
  parseIndoorBikeData, parseSupportedPowerRange,
} from '../src/protocols/ftms';
import { dv, fromHex } from '../src/util/bytes';

describe('FTMS Indoor Bike Data', () => {
  it('parses speed+cadence+power (flags 0x0044)', () => {
    // flags 0x0044: speed present (bit0=0), cadence (bit2), power (bit6)
    // speed 30.00 km/h = 3000 = 0x0bb8, cadence 90 rpm = 180 = 0x00b4, power 250 = 0x00fa
    const d = parseIndoorBikeData(dv(fromHex('44 00 b8 0b b4 00 fa 00')));
    expect(d).toEqual({ speedKmh: 30, cadenceRpm: 90, powerW: 250 });
  });

  it('honours inverted bit 0 (More Data => no speed field)', () => {
    // flags 0x0041: no speed, power present
    const d = parseIndoorBikeData(dv(fromHex('41 00 64 00')));
    expect(d).toEqual({ powerW: 100 });
  });

  it('parses distance (uint24), resistance and elapsed time', () => {
    // flags: bit4 distance, bit5 resistance, bit6 power, bit11 elapsed => 0x0870, plus speed
    const hex = '70 08 e8 03 10 27 00 05 00 c8 00 3c 00';
    const d = parseIndoorBikeData(dv(fromHex(hex)));
    expect(d).toEqual({ speedKmh: 10, totalDistanceM: 10000, resistanceLevel: 5, powerW: 200, elapsedTimeS: 60 });
  });

  it('round-trips the encoder used by the simulator', () => {
    const b = encodeIndoorBikeData({ speedKmh: 31.5, cadenceRpm: 87.5, powerW: 203 });
    expect(parseIndoorBikeData(dv(b))).toEqual({ speedKmh: 31.5, cadenceRpm: 87.5, powerW: 203 });
  });
});

describe('FTMS feature / range / control point', () => {
  it('decodes features', () => {
    const f = parseFtmsFeature(dv(fromHex('02 40 00 00 08 a0 00 00')));
    expect(f.machine).toEqual(['cadence', 'powerMeasurement']);
    expect(f.target).toEqual(['powerTarget', 'indoorBikeSimulation', 'spinDownControl']);
  });

  it('decodes power range little-endian', () => {
    // SmartSpin2k bug class: byte order must be LE.
    expect(parseSupportedPowerRange(dv(fromHex('00 00 d0 07 01 00')))).toEqual({ minW: 0, maxW: 2000, incrementW: 1 });
  });

  it('encodes commands', () => {
    expect(Array.from(ftmsCommand.requestControl())).toEqual([0x00]);
    expect(Array.from(ftmsCommand.setTargetPower(250))).toEqual([0x05, 0xfa, 0x00]);
    expect(Array.from(ftmsCommand.setTargetPower(300))).toEqual([0x05, 0x2c, 0x01]);
    expect(Array.from(ftmsCommand.stop(2))).toEqual([0x08, 0x02]);
  });

  it('parses responses', () => {
    expect(parseFtmsResponse(dv(fromHex('80 05 01')))).toMatchObject({ requestOp: 5, result: 1, resultName: 'success' });
    expect(parseFtmsResponse(dv(fromHex('80 05 05')))!.resultName).toBe('controlNotPermitted');
    expect(parseFtmsResponse(dv(fromHex('08 fa 00')))).toBeUndefined();
  });

  it('describes machine status', () => {
    expect(describeMachineStatus(dv(fromHex('08 c8 00')))).toBe('targetPowerChanged 200W');
    expect(describeMachineStatus(dv(fromHex('ff')))).toBe('controlPermissionLost');
  });
});
