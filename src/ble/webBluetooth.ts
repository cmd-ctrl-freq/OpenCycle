import type { BleDevice, CharProps, GattCharacteristic, GattService, RequestOptions, Transport, Unsubscribe } from './transport';

/**
 * Serializes GATT operations: Chrome rejects overlapping operations with
 * "GATT operation already in progress", which is easy to hit on slow trainers.
 */
/** Chrome normally settles a GATT operation within a second or two; past this one is treated as stuck. */
export const GATT_TIMEOUT_MS = 10_000;
/** Service discovery can be slow on a first connection (Chrome walks the whole GATT table). */
export const DISCOVERY_TIMEOUT_MS = 30_000;

/**
 * ...with a timeout: an operation Chrome never settles fails after GATT_TIMEOUT_MS instead of blocking every
 * later write (target changes, the brake release) while the screen looks normal. The caller's retry logic
 * then takes over.
 */
export class GattQueue {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly timeoutMs = GATT_TIMEOUT_MS) {}
  run<T>(op: () => Promise<T>, timeoutMs = this.timeoutMs): Promise<T> {
    const timed = () => new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`GATT operation timed out after ${timeoutMs / 1000} s`)), timeoutMs);
      op().then(
        (v) => { clearTimeout(timer); resolve(v); },
        (e) => { clearTimeout(timer); reject(e); },
      );
    });
    const next = this.tail.then(timed, timed);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

function copy(v: DataView): DataView {
  return new DataView(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
}

class WebChar implements GattCharacteristic {
  readonly uuid: string;
  readonly serviceUuid: string;
  readonly properties: CharProps;
  constructor(private readonly c: BluetoothRemoteGATTCharacteristic, private readonly q: GattQueue) {
    this.uuid = c.uuid.toLowerCase();
    this.serviceUuid = c.service.uuid.toLowerCase();
    const p = c.properties;
    this.properties = {
      read: p.read,
      write: p.write,
      writeWithoutResponse: p.writeWithoutResponse,
      notify: p.notify,
      indicate: p.indicate,
    };
  }
  read(): Promise<DataView> {
    return this.q.run(async () => copy(await this.c.readValue()));
  }
  write(data: Uint8Array, opts?: { withoutResponse?: boolean }): Promise<void> {
    const buf = data.slice();
    const noResp = opts?.withoutResponse ?? (!this.properties.write && this.properties.writeWithoutResponse);
    return this.q.run(() => (noResp ? this.c.writeValueWithoutResponse(buf) : this.c.writeValueWithResponse(buf)));
  }
  async subscribe(cb: (value: DataView) => void): Promise<Unsubscribe> {
    const handler = (ev: Event) => {
      const v = (ev.target as BluetoothRemoteGATTCharacteristic).value;
      if (v) cb(copy(v));
    };
    this.c.addEventListener('characteristicvaluechanged', handler);
    try {
      await this.q.run(() => this.c.startNotifications());
    } catch (e) {
      this.c.removeEventListener('characteristicvaluechanged', handler);
      throw e;
    }
    return async () => {
      this.c.removeEventListener('characteristicvaluechanged', handler);
      try {
        await this.q.run(() => this.c.stopNotifications());
      } catch {
        /* already disconnected */
      }
    };
  }
}

class WebService implements GattService {
  readonly uuid: string;
  private cache?: GattCharacteristic[];
  constructor(private readonly s: BluetoothRemoteGATTService, private readonly q: GattQueue) {
    this.uuid = s.uuid.toLowerCase();
  }
  async characteristics(): Promise<GattCharacteristic[]> {
    if (!this.cache) {
      const chars = await this.q.run(() => this.s.getCharacteristics(), DISCOVERY_TIMEOUT_MS);
      this.cache = chars.map((c) => new WebChar(c, this.q));
    }
    return this.cache;
  }
}

class WebDevice implements BleDevice {
  private q = new GattQueue();
  private serviceCache?: GattService[];
  constructor(private readonly d: BluetoothDevice) {
    d.addEventListener('gattserverdisconnected', () => {
      this.serviceCache = undefined;
      this.q = new GattQueue();
    });
  }
  get id() { return this.d.id; }
  get name() { return this.d.name ?? undefined; }
  async connect(): Promise<void> {
    if (!this.d.gatt) throw new Error('Device has no GATT server');
    await this.d.gatt.connect();
  }
  disconnect(): void { this.d.gatt?.disconnect(); }
  isConnected(): boolean { return !!this.d.gatt?.connected; }
  onDisconnected(cb: () => void): () => void {
    const h = () => cb();
    this.d.addEventListener('gattserverdisconnected', h);
    return () => this.d.removeEventListener('gattserverdisconnected', h);
  }
  async services(): Promise<GattService[]> {
    if (!this.serviceCache) {
      const gatt = this.d.gatt;
      if (!gatt?.connected) throw new Error('Not connected');
      // Only services listed in optionalServices are visible to Web Bluetooth.
      const svcs = await this.q.run(() => gatt.getPrimaryServices(), DISCOVERY_TIMEOUT_MS);
      this.serviceCache = svcs.map((s) => new WebService(s, this.q));
    }
    return this.serviceCache;
  }
}

/** Shown instead of a raw `TypeError … requestDevice` in browsers without Web Bluetooth (iPhone, iPad, Firefox). */
export const NO_WEB_BLUETOOTH =
  'Web Bluetooth is not available in this browser. Use Chrome or Edge on a computer or an Android phone, over https or http://localhost.';

export class WebBluetoothTransport implements Transport {
  readonly kind = 'web-bluetooth' as const;
  async isAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.bluetooth) return false;
    try {
      return await navigator.bluetooth.getAvailability();
    } catch {
      return true; // some browsers lack getAvailability but still work
    }
  }
  async requestDevice(opts: RequestOptions): Promise<BleDevice> {
    if (typeof navigator === 'undefined' || !navigator.bluetooth) throw new Error(NO_WEB_BLUETOOTH);
    const acceptAll = opts.services?.length ? false : (opts.acceptAllDevices ?? true);
    const options: RequestDeviceOptions = opts.services?.length
      ? { filters: [{ services: opts.services }], optionalServices: opts.optionalServices }
      : acceptAll
      ? { acceptAllDevices: true, optionalServices: opts.optionalServices }
      : {
          filters: (opts.namePrefixes ?? []).map((namePrefix) => ({ namePrefix })),
          optionalServices: opts.optionalServices,
        };
    const d = await navigator.bluetooth.requestDevice(options);
    return new WebDevice(d);
  }
  canRemember(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.bluetooth?.getDevices === 'function';
  }
  async rememberedDevice(id: string): Promise<BleDevice | undefined> {
    if (!this.canRemember()) return undefined;
    const d = (await navigator.bluetooth.getDevices()).find((x) => x.id === id);
    if (!d) return undefined;
    await waitForAdvertisement(d, ADVERTISEMENT_WAIT_MS);
    return new WebDevice(d);
  }
}

/** How long to listen for a remembered trainer before trying to connect anyway. */
export const ADVERTISEMENT_WAIT_MS = 6000;

/**
 * Chrome on desktop often can't connect to a device from getDevices() until it has seen it advertise in
 * this session, so listen briefly first where the browser allows it. Best effort: on a timeout or without
 * watchAdvertisements() the caller just tries to connect.
 */
async function waitForAdvertisement(d: BluetoothDevice, ms: number): Promise<void> {
  if (typeof d.watchAdvertisements !== 'function') return;
  const abort = new AbortController();
  try {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      d.addEventListener('advertisementreceived', () => { clearTimeout(timer); resolve(); }, { once: true });
      d.watchAdvertisements({ signal: abort.signal }).catch(() => { clearTimeout(timer); resolve(); });
    });
  } finally {
    abort.abort();
  }
}
