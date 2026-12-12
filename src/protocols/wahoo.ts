/**
 * Wahoo legacy trainer control characteristic (a026e005-…), which some Saris/CycleOps
 * Hammer firmware also implements. The H1 only accepted ERG writes here after the unlock.
 * Response handling is best-effort: we treat any indication as an ack and decode
 * the common "01 <op>" success pattern.
 */
export const WahooOp = {
  unlock: 0x20,
  setResistanceMode: 0x40,
  setStandardMode: 0x41,
  setErgMode: 0x42,
  setSimMode: 0x43,
  setWheelCircumference: 0x48,
} as const;

/** Delay the H1 needed between unlock and the first ERG write. */
export const WAHOO_UNLOCK_SETTLE_MS = 700;

export const wahooCommand = {
  unlock: () => Uint8Array.of(WahooOp.unlock, 0xee, 0xfc),
  setErg(watts: number): Uint8Array {
    const w = Math.max(0, Math.min(0xffff, Math.round(watts)));
    return Uint8Array.of(WahooOp.setErgMode, w & 0xff, w >> 8);
  },
  /** ERG 0 W, which releases the brake on Hammer units. */
  release: () => Uint8Array.of(WahooOp.setErgMode, 0, 0),
};

export interface WahooResponse { ok: boolean; opcode: number; raw: Uint8Array }

export function parseWahooResponse(v: DataView): WahooResponse {
  const raw = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return { ok: raw[0] === 0x01, opcode: raw[1] ?? -1, raw };
}

export function decodeWahooCommand(b: Uint8Array): { op: number; watts?: number } {
  if (b[0] === WahooOp.setErgMode && b.length >= 3) return { op: b[0], watts: b[1] | (b[2] << 8) };
  return { op: b[0] };
}
