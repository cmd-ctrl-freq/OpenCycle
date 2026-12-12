/** Byte helpers shared by the protocol codecs. */

export function toHex(data: DataView | Uint8Array | ArrayBuffer): string {
  const u8 =
    data instanceof Uint8Array
      ? data
      : data instanceof DataView
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
  return Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new Error(`odd-length hex: ${hex}`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function dv(bytes: Uint8Array | number[]): DataView {
  const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
}

/** Little-endian 24-bit unsigned read. */
export function getUint24(view: DataView, offset: number): number {
  return view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
}

/** Expand 16-bit SIG UUID numbers to the full lower-case 128-bit form used by Web Bluetooth. */
export function uuid(id: number | string): string {
  if (typeof id === 'number') return `0000${id.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  const s = id.toLowerCase();
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}-0000-1000-8000-00805f9b34fb`;
  if (/^0x[0-9a-f]{4}$/.test(s)) return `0000${s.slice(2)}-0000-1000-8000-00805f9b34fb`;
  return s;
}

/** Short display form: 16-bit SIG UUIDs become "0x1826". */
export function shortUuid(full: string): string {
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(full.toLowerCase());
  return m ? `0x${m[1]}` : full.toLowerCase();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
