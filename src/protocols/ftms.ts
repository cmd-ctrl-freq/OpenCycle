/**
 * Fitness Machine Service (FTMS 1.0) codecs. Written from the Bluetooth SIG spec.
 * All multi-byte fields are little-endian.
 */
import { getUint24 } from '../util/bytes';

export interface IndoorBikeData {
  speedKmh?: number;
  avgSpeedKmh?: number;
  cadenceRpm?: number;
  avgCadenceRpm?: number;
  totalDistanceM?: number;
  resistanceLevel?: number;
  powerW?: number;
  avgPowerW?: number;
  totalEnergyKcal?: number;
  energyPerHourKcal?: number;
  energyPerMinuteKcal?: number;
  heartRateBpm?: number;
  metabolicEquivalent?: number;
  elapsedTimeS?: number;
  remainingTimeS?: number;
}

/** Parse Indoor Bike Data (0x2AD2). Note bit 0 is inverted: 0 means speed IS present. */
export function parseIndoorBikeData(v: DataView): IndoorBikeData {
  const flags = v.getUint16(0, true);
  let o = 2;
  const out: IndoorBikeData = {};
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  if (!has(0)) { out.speedKmh = v.getUint16(o, true) / 100; o += 2; }
  if (has(1)) { out.avgSpeedKmh = v.getUint16(o, true) / 100; o += 2; }
  if (has(2)) { out.cadenceRpm = v.getUint16(o, true) / 2; o += 2; }
  if (has(3)) { out.avgCadenceRpm = v.getUint16(o, true) / 2; o += 2; }
  if (has(4)) { out.totalDistanceM = getUint24(v, o); o += 3; }
  if (has(5)) { out.resistanceLevel = v.getInt16(o, true); o += 2; }
  if (has(6)) { out.powerW = v.getInt16(o, true); o += 2; }
  if (has(7)) { out.avgPowerW = v.getInt16(o, true); o += 2; }
  if (has(8)) {
    out.totalEnergyKcal = v.getUint16(o, true);
    out.energyPerHourKcal = v.getUint16(o + 2, true);
    out.energyPerMinuteKcal = v.getUint8(o + 4);
    o += 5;
  }
  if (has(9)) { out.heartRateBpm = v.getUint8(o); o += 1; }
  if (has(10)) { out.metabolicEquivalent = v.getUint8(o) / 10; o += 1; }
  if (has(11)) { out.elapsedTimeS = v.getUint16(o, true); o += 2; }
  if (has(12)) { out.remainingTimeS = v.getUint16(o, true); o += 2; }
  return out;
}

/** Encode Indoor Bike Data with speed, cadence and power (what the simulator emits). */
export function encodeIndoorBikeData(d: { speedKmh: number; cadenceRpm: number; powerW: number }): Uint8Array {
  const flags = (1 << 2) | (1 << 6); // speed present (bit0 = 0), cadence, power
  const b = new Uint8Array(8);
  const v = new DataView(b.buffer);
  v.setUint16(0, flags, true);
  v.setUint16(2, Math.round(d.speedKmh * 100), true);
  v.setUint16(4, Math.round(d.cadenceRpm * 2), true);
  v.setInt16(6, Math.round(d.powerW), true);
  return b;
}

const MACHINE_FEATURES = [
  'avgSpeed', 'cadence', 'totalDistance', 'inclination', 'elevationGain', 'pace', 'stepCount',
  'resistanceLevel', 'strideCount', 'expendedEnergy', 'heartRate', 'metabolicEquivalent',
  'elapsedTime', 'remainingTime', 'powerMeasurement', 'forceOnBelt', 'userData',
] as const;
const TARGET_FEATURES = [
  'speedTarget', 'inclinationTarget', 'resistanceTarget', 'powerTarget', 'heartRateTarget',
  'expendedEnergyTarget', 'stepNumberTarget', 'strideNumberTarget', 'distanceTarget',
  'trainingTimeTarget', 'timeInTwoZonesTarget', 'timeInThreeZonesTarget', 'timeInFiveZonesTarget',
  'indoorBikeSimulation', 'wheelCircumference', 'spinDownControl', 'cadenceTarget',
] as const;

export interface FtmsFeatures {
  machine: string[];
  target: string[];
  raw: { machine: number; target: number };
}

/** Parse Fitness Machine Feature (0x2ACC). */
export function parseFtmsFeature(v: DataView): FtmsFeatures {
  const machine = v.getUint32(0, true);
  const target = v.byteLength >= 8 ? v.getUint32(4, true) : 0;
  return {
    machine: MACHINE_FEATURES.filter((_, i) => machine & (1 << i)),
    target: TARGET_FEATURES.filter((_, i) => target & (1 << i)),
    raw: { machine, target },
  };
}

export interface PowerRange { minW: number; maxW: number; incrementW: number }

/** Parse Supported Power Range (0x2AD8). */
export function parseSupportedPowerRange(v: DataView): PowerRange {
  return { minW: v.getInt16(0, true), maxW: v.getInt16(2, true), incrementW: v.getUint16(4, true) };
}

export const FtmsOp = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetResistance: 0x04,
  setTargetPower: 0x05,
  startOrResume: 0x07,
  stopOrPause: 0x08,
  setIndoorBikeSimulation: 0x11,
  spinDownControl: 0x13,
  responseCode: 0x80,
} as const;

export const FtmsResult: Record<number, string> = {
  0x01: 'success',
  0x02: 'opCodeNotSupported',
  0x03: 'invalidParameter',
  0x04: 'operationFailed',
  0x05: 'controlNotPermitted',
};

export const ftmsCommand = {
  requestControl: () => Uint8Array.of(FtmsOp.requestControl),
  reset: () => Uint8Array.of(FtmsOp.reset),
  start: () => Uint8Array.of(FtmsOp.startOrResume),
  /** 1 = stop, 2 = pause */
  stop: (mode: 1 | 2 = 1) => Uint8Array.of(FtmsOp.stopOrPause, mode),
  setTargetPower(watts: number): Uint8Array {
    const b = new Uint8Array(3);
    const v = new DataView(b.buffer);
    b[0] = FtmsOp.setTargetPower;
    v.setInt16(1, Math.round(watts), true);
    return b;
  },
};

export interface FtmsResponse { requestOp: number; result: number; resultName: string; params: Uint8Array }

/** Parse a Fitness Machine Control Point indication. Returns undefined if not a response (0x80). */
export function parseFtmsResponse(v: DataView): FtmsResponse | undefined {
  if (v.byteLength < 3 || v.getUint8(0) !== FtmsOp.responseCode) return undefined;
  const result = v.getUint8(2);
  return {
    requestOp: v.getUint8(1),
    result,
    resultName: FtmsResult[result] ?? `unknown(0x${result.toString(16)})`,
    params: new Uint8Array(v.buffer, v.byteOffset + 3, v.byteLength - 3),
  };
}

export function encodeFtmsResponse(requestOp: number, result: number): Uint8Array {
  return Uint8Array.of(FtmsOp.responseCode, requestOp, result);
}

const MACHINE_STATUS: Record<number, string> = {
  0x01: 'reset', 0x02: 'stoppedOrPausedByUser', 0x03: 'stoppedBySafetyKey', 0x04: 'startedOrResumedByUser',
  0x05: 'targetSpeedChanged', 0x06: 'targetInclineChanged', 0x07: 'targetResistanceChanged',
  0x08: 'targetPowerChanged', 0x09: 'targetHeartRateChanged', 0x12: 'indoorBikeSimulationChanged',
  0x13: 'wheelCircumferenceChanged', 0x14: 'spinDownStatus', 0xff: 'controlPermissionLost',
};

export function describeMachineStatus(v: DataView): string {
  if (v.byteLength === 0) return 'empty';
  const op = v.getUint8(0);
  const name = MACHINE_STATUS[op] ?? `unknown(0x${op.toString(16)})`;
  if (op === 0x08 && v.byteLength >= 3) return `${name} ${v.getInt16(1, true)}W`;
  return name;
}
