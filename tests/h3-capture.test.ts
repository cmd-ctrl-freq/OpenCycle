/**
 * Replays bytes from the first real Saris H3 probe (captures/h3-probe-2026-12-12.json)
 * through the codecs, so the parsers stay correct against the actual trainer.
 */
import raw from '../captures/h3-probe-2026-12-12.json?raw';
import { describe, expect, it } from 'vitest';
import type { Capture } from '../src/ble/capture';
import { CHR } from '../src/protocols/uuids';
import { dv, fromHex } from '../src/util/bytes';
import { parseFtmsFeature, parseFtmsResponse, parseIndoorBikeData, parseSupportedPowerRange } from '../src/protocols/ftms';
import { parseCyclingPowerMeasurement } from '../src/protocols/cps';
import { parseWahooResponse } from '../src/protocols/wahoo';
import { parseCycleOpsResponse } from '../src/protocols/cycleops';

const cap: Capture = JSON.parse(raw);

const bytes = (type: string, chr: string, nth = 0) => {
  const e = cap.events.filter((x) => x.type === type && x.chr === chr)[nth];
  if (!e?.hex) throw new Error(`no ${type} on ${chr}`);
  return dv(fromHex(e.hex));
};
const text = (chr: string) => new TextDecoder().decode(bytes('read', chr));

describe('real H3 capture (fw 31.059)', () => {
  it('identifies the trainer', () => {
    expect(cap.device?.name).toBe('Hammer 20858');
    expect(text(CHR.manufacturerName)).toBe('Saris');
    expect(text(CHR.modelNumber)).toBe('321');
    expect(text(CHR.firmwareRevision)).toBe('31.059');
  });

  it('advertises FTMS ERG (power target) with a 0-3000 W range', () => {
    const f = parseFtmsFeature(bytes('read', CHR.ftmsFeature));
    expect(f.target).toContain('powerTarget');
    expect(parseSupportedPowerRange(bytes('read', CHR.supportedPowerRange))).toEqual({ minW: 0, maxW: 3000, incrementW: 1 });
  });

  it('parses Indoor Bike Data and Cycling Power Measurement (rider pedaling, yet all zero: see bench test)', () => {
    const ibd = parseIndoorBikeData(bytes('notify', CHR.indoorBikeData));
    expect(ibd).toMatchObject({ speedKmh: 0, cadenceRpm: 0, powerW: 0, resistanceLevel: 0 });
    const cp = parseCyclingPowerMeasurement(bytes('notify', CHR.cpMeasurement));
    expect(cp.powerW).toBe(0);
    expect(cp.wheelRevs).toBe(36650);
    expect(cp.crankRevs).toBe(0x4054);
  });

  it('decodes all three control-path replies', () => {
    expect(parseFtmsResponse(bytes('notify', CHR.ftmsControlPoint))).toMatchObject({ requestOp: 0x00, result: 0x01 });
    expect(parseWahooResponse(bytes('notify', CHR.wahooTrainer))).toMatchObject({ ok: true, opcode: 0x20 });
    expect(parseCycleOpsResponse(bytes('notify', CHR.cycleOpsControl))).toMatchObject({ mode: 0, statusName: 'speedOkay' });
  });
});
