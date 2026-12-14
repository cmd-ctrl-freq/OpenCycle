/**
 * Minimal GATT abstraction. The app only talks to these interfaces, so the same code runs
 * against real Web Bluetooth, the simulator, recorded captures, or (later) a Capacitor
 * native BLE plugin on Android.
 */
export interface CharProps {
  read: boolean;
  write: boolean;
  writeWithoutResponse: boolean;
  notify: boolean;
  indicate: boolean;
}

export type Unsubscribe = () => Promise<void>;

export interface GattCharacteristic {
  readonly uuid: string;
  readonly serviceUuid: string;
  readonly properties: CharProps;
  read(): Promise<DataView>;
  write(data: Uint8Array, opts?: { withoutResponse?: boolean }): Promise<void>;
  /** Enables notifications/indications and delivers every value to `cb`. */
  subscribe(cb: (value: DataView) => void): Promise<Unsubscribe>;
}

export interface GattService {
  readonly uuid: string;
  characteristics(): Promise<GattCharacteristic[]>;
}

export interface BleDevice {
  readonly id: string;
  readonly name: string | undefined;
  connect(): Promise<void>;
  disconnect(): void;
  isConnected(): boolean;
  /** Returns an unregister function. */
  onDisconnected(cb: () => void): () => void;
  services(): Promise<GattService[]>;
}

export interface RequestOptions {
  optionalServices: string[];
  /** Show every nearby device instead of filtering (default true: the H3 may not advertise FTMS). */
  acceptAllDevices?: boolean;
  namePrefixes?: string[];
  /** Only show devices advertising one of these services (e.g. heart rate straps). */
  services?: string[];
}

export interface Transport {
  readonly kind: 'web-bluetooth' | 'sim' | 'replay' | 'capacitor';
  isAvailable(): Promise<boolean>;
  requestDevice(opts: RequestOptions): Promise<BleDevice>;
  /**
   * Whether this browser can hand back a device chosen in an earlier visit without showing the picker
   * (Web Bluetooth `getDevices()`; not available in every Chrome).
   */
  canRemember(): boolean;
  /** A device chosen before, by id, if the browser still allows access to it; undefined otherwise. */
  rememberedDevice(id: string): Promise<BleDevice | undefined>;
}

export const NO_PROPS: CharProps = { read: false, write: false, writeWithoutResponse: false, notify: false, indicate: false };

/** Look up a characteristic by service + characteristic UUID; undefined if absent. */
export async function findCharacteristic(
  device: BleDevice,
  serviceUuid: string,
  charUuid: string,
): Promise<GattCharacteristic | undefined> {
  const svc = (await device.services()).find((s) => s.uuid === serviceUuid);
  if (!svc) return undefined;
  return (await svc.characteristics()).find((c) => c.uuid === charUuid);
}

export function describeProps(p: CharProps): string {
  return (Object.keys(p) as (keyof CharProps)[]).filter((k) => p[k]).join(',');
}
