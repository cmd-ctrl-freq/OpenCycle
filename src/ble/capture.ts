/**
 * Capture format: a timestamped log of every GATT interaction with a trainer.
 * Captures from the user's H3 are committed to /captures and replayed in tests.
 */
import { toHex } from '../util/bytes';
import { uuidName } from '../protocols/uuids';
import type { BleDevice, CharProps, GattCharacteristic, GattService, Unsubscribe } from './transport';

export const CAPTURE_VERSION = 1;

export type CaptureEventType = 'read' | 'write' | 'notify' | 'subscribe' | 'connect' | 'disconnect' | 'log' | 'error' | 'mark';

export interface CaptureEvent {
  /** Milliseconds since capture start. */
  t: number;
  type: CaptureEventType;
  svc?: string;
  chr?: string;
  hex?: string;
  note?: string;
}

export interface CaptureGattChar { uuid: string; name?: string; props: CharProps }
export interface CaptureGattService { uuid: string; name?: string; chars: CaptureGattChar[] }

export interface Capture {
  version: number;
  kind: string;
  app: string;
  startedAt: string;
  userAgent: string;
  transport: string;
  device?: { id: string; name?: string };
  gatt?: CaptureGattService[];
  summary?: Record<string, unknown>;
  events: CaptureEvent[];
}

export class CaptureRecorder {
  readonly capture: Capture;
  private readonly t0: number;
  private listeners = new Set<(e: CaptureEvent) => void>();

  constructor(kind: string, transport: string, private readonly now: () => number = () => performance.now()) {
    this.t0 = now();
    this.capture = {
      version: CAPTURE_VERSION,
      kind,
      app: 'OpenCycle 0.1.0',
      startedAt: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
      transport,
      events: [],
    };
  }

  add(e: Omit<CaptureEvent, 't'>): CaptureEvent {
    const ev: CaptureEvent = { t: Math.round((this.now() - this.t0) * 10) / 10, ...e };
    this.capture.events.push(ev);
    for (const l of this.listeners) l(ev);
    return ev;
  }

  log(note: string) { return this.add({ type: 'log', note }); }
  error(note: string) { return this.add({ type: 'error', note }); }
  mark(note: string) { return this.add({ type: 'mark', note }); }

  onEvent(cb: (e: CaptureEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  toJSON(): string {
    return JSON.stringify(this.capture, null, 1);
  }
}

export function describeEvent(e: CaptureEvent): string {
  const where = e.chr ? ` ${uuidName(e.chr) ?? e.chr}` : '';
  const hex = e.hex !== undefined ? ` [${e.hex}]` : '';
  const note = e.note ? ` ${e.note}` : '';
  return `${(e.t / 1000).toFixed(2).padStart(7)}s ${e.type.padEnd(9)}${where}${hex}${note}`;
}

class RecChar implements GattCharacteristic {
  constructor(private readonly c: GattCharacteristic, private readonly r: CaptureRecorder) {}
  get uuid() { return this.c.uuid; }
  get serviceUuid() { return this.c.serviceUuid; }
  get properties() { return this.c.properties; }
  async read(): Promise<DataView> {
    try {
      const v = await this.c.read();
      this.r.add({ type: 'read', svc: this.serviceUuid, chr: this.uuid, hex: toHex(v) });
      return v;
    } catch (e) {
      this.r.add({ type: 'error', svc: this.serviceUuid, chr: this.uuid, note: `read failed: ${String(e)}` });
      throw e;
    }
  }
  async write(data: Uint8Array, opts?: { withoutResponse?: boolean }): Promise<void> {
    this.r.add({ type: 'write', svc: this.serviceUuid, chr: this.uuid, hex: toHex(data), note: opts?.withoutResponse ? 'noResp' : undefined });
    try {
      await this.c.write(data, opts);
    } catch (e) {
      this.r.add({ type: 'error', svc: this.serviceUuid, chr: this.uuid, note: `write failed: ${String(e)}` });
      throw e;
    }
  }
  async subscribe(cb: (value: DataView) => void): Promise<Unsubscribe> {
    try {
      const unsub = await this.c.subscribe((v) => {
        this.r.add({ type: 'notify', svc: this.serviceUuid, chr: this.uuid, hex: toHex(v) });
        cb(v);
      });
      this.r.add({ type: 'subscribe', svc: this.serviceUuid, chr: this.uuid });
      return unsub;
    } catch (e) {
      this.r.add({ type: 'error', svc: this.serviceUuid, chr: this.uuid, note: `subscribe failed: ${String(e)}` });
      throw e;
    }
  }
}

class RecService implements GattService {
  private cache?: GattCharacteristic[];
  constructor(private readonly s: GattService, private readonly r: CaptureRecorder) {}
  get uuid() { return this.s.uuid; }
  async characteristics(): Promise<GattCharacteristic[]> {
    this.cache ??= (await this.s.characteristics()).map((c) => new RecChar(c, this.r));
    return this.cache;
  }
}

/** Wraps a device so every GATT operation is logged to the recorder. */
export function recordDevice(d: BleDevice, r: CaptureRecorder): BleDevice {
  let svcCache: GattService[] | undefined;
  r.capture.device = { id: d.id, name: d.name };
  d.onDisconnected(() => {
    svcCache = undefined;
    r.add({ type: 'disconnect' });
  });
  return {
    get id() { return d.id; },
    get name() { return d.name; },
    async connect() {
      await d.connect();
      r.add({ type: 'connect', note: d.name });
    },
    disconnect() { d.disconnect(); },
    isConnected() { return d.isConnected(); },
    onDisconnected(cb) { return d.onDisconnected(cb); },
    async services() {
      svcCache ??= (await d.services()).map((s) => new RecService(s, r));
      return svcCache;
    },
  };
}

export function downloadCapture(r: CaptureRecorder | Capture, filenameHint: string): void {
  const c = r instanceof CaptureRecorder ? r.capture : r;
  const blob = new Blob([JSON.stringify(c, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  const stamp = c.startedAt.replace(/[:.]/g, '-');
  a.href = URL.createObjectURL(blob);
  a.download = `opencycle-${filenameHint}-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
