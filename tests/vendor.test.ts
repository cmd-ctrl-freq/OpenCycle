import { describe, expect, it } from 'vitest';
import { decodeWahooCommand, parseWahooResponse, wahooCommand } from '../src/protocols/wahoo';
import { cycleOps, cycleOpsCommand, CycleOpsMode, encodeCycleOpsResponse, parseCycleOpsResponse } from '../src/protocols/cycleops';
import { dv, fromHex, toHex } from '../src/util/bytes';

describe('Wahoo legacy (a026e005)', () => {
  it('matches the byte sequences verified on a Saris Hammer', () => {
    expect(toHex(wahooCommand.unlock())).toBe('20 ee fc');
    expect(toHex(wahooCommand.setErg(250))).toBe('42 fa 00');
    expect(toHex(wahooCommand.setErg(300))).toBe('42 2c 01');
    expect(toHex(wahooCommand.release())).toBe('42 00 00');
  });

  it('clamps out-of-range targets', () => {
    expect(decodeWahooCommand(wahooCommand.setErg(-5)).watts).toBe(0);
  });

  it('parses ack', () => {
    expect(parseWahooResponse(dv(fromHex('01 42')))).toMatchObject({ ok: true, opcode: 0x42 });
    expect(parseWahooResponse(dv(fromHex('02 42'))).ok).toBe(false);
  });
});

describe('CycleOps proprietary (ca31a533)', () => {
  it('encodes 10-byte commands', () => {
    expect(toHex(cycleOps.headless())).toBe('00 10 00 00 00 00 00 00 00 00');
    expect(toHex(cycleOps.manualPower(250))).toBe('00 10 01 fa 00 00 00 00 00 00');
    expect(toHex(cycleOpsCommand(CycleOpsMode.manualSlope, 7500, 25))).toBe('00 10 02 4c 1d 19 00 00 00 00');
  });

  it('parses responses and rejects foreign payloads', () => {
    const r = parseCycleOpsResponse(dv(encodeCycleOpsResponse(1, 250, 0, 0)));
    expect(r).toEqual({ mode: 1, p1: 250, p2: 0, status: 0, statusName: 'speedOkay' });
    expect(parseCycleOpsResponse(dv(fromHex('01 00 00 20 01 fa 00 00 00 00')))).toBeUndefined();
    expect(parseCycleOpsResponse(dv(fromHex('01 00')))).toBeUndefined();
  });
});
