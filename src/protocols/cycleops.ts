/**
 * CycleOps / Saris proprietary control (service c0f4013a-…, characteristic ca31a533-…).
 * Layout per Kinetic's open SwiftySensors work and QZ:
 *   write:    00 10 <mode> <p1 int16 LE> <p2 int16 LE> 00 00 00
 *   response: <code u16> 00 10 <mode> <p1> <p2> <status>
 * On a Hammer H1 writes were acknowledged but ignored; the H3 is unverified.
 * Allow >= 3 s between power writes.
 */
export const CycleOpsMode = {
  headless: 0x00,
  manualPower: 0x01,
  manualSlope: 0x02,
  powerRange: 0x03,
  warmUp: 0x04,
  rollDown: 0x05,
} as const;

export const CycleOpsStatus: Record<number, string> = {
  0x00: 'speedOkay',
  0x01: 'speedUp',
  0x02: 'speedDown',
  0x03: 'rollDownInitializing',
  0x04: 'rollDownInProcess',
  0x05: 'rollDownPassed',
  0x06: 'rollDownFailed',
};

export const CYCLEOPS_MIN_WRITE_INTERVAL_MS = 3000;

export function cycleOpsCommand(mode: number, p1 = 0, p2 = 0): Uint8Array {
  const b = new Uint8Array(10);
  const v = new DataView(b.buffer);
  b[0] = 0x00;
  b[1] = 0x10;
  b[2] = mode;
  v.setInt16(3, Math.round(p1), true);
  v.setInt16(5, Math.round(p2), true);
  return b;
}

export const cycleOps = {
  headless: () => cycleOpsCommand(CycleOpsMode.headless),
  manualPower: (watts: number) => cycleOpsCommand(CycleOpsMode.manualPower, watts),
};

export interface CycleOpsResponse { mode: number; p1: number; p2: number; status: number; statusName: string }

export function parseCycleOpsResponse(v: DataView): CycleOpsResponse | undefined {
  if (v.byteLength < 10) return undefined;
  if (v.getUint16(2, true) !== 0x1000) return undefined;
  const status = v.getUint8(9);
  return {
    mode: v.getUint8(4),
    p1: v.getInt16(5, true),
    p2: v.getInt16(7, true),
    status,
    statusName: CycleOpsStatus[status] ?? `unknown(0x${status.toString(16)})`,
  };
}

export function encodeCycleOpsResponse(mode: number, p1: number, p2: number, status: number): Uint8Array {
  const b = new Uint8Array(10);
  const v = new DataView(b.buffer);
  v.setUint16(0, 0x0001, true);
  v.setUint16(2, 0x1000, true);
  b[4] = mode;
  v.setInt16(5, p1, true);
  v.setInt16(7, p2, true);
  b[9] = status;
  return b;
}
