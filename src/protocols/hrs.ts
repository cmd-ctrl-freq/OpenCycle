/** Heart Rate Service (Bluetooth SIG HRS 1.0): Heart Rate Measurement 0x2A37. */
export interface HeartRateMeasurement {
  bpm: number;
  /** undefined when the strap doesn't report skin contact */
  contact?: boolean;
  /** RR intervals in ms */
  rrMs: number[];
}

export function parseHeartRateMeasurement(v: DataView): HeartRateMeasurement {
  const flags = v.getUint8(0);
  let o = 1;
  const bpm = flags & 0x01 ? v.getUint16(o, true) : v.getUint8(o);
  o += flags & 0x01 ? 2 : 1;
  const contact = flags & 0x04 ? (flags & 0x02) !== 0 : undefined;
  if (flags & 0x08) o += 2; // energy expended
  const rrMs: number[] = [];
  if (flags & 0x10) for (; o + 1 < v.byteLength; o += 2) rrMs.push(Math.round((v.getUint16(o, true) / 1024) * 1000));
  return { bpm, contact, rrMs };
}

export function encodeHeartRateMeasurement(bpm: number): Uint8Array {
  return Uint8Array.of(0x06, Math.max(0, Math.min(255, Math.round(bpm)))); // uint8, contact detected
}
