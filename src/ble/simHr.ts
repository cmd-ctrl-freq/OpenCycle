/** Simulated heart rate strap: HR follows the simulated trainer's power with a slow lag. */
import { NO_PROPS, type BleDevice, type GattCharacteristic, type GattService, type Unsubscribe } from './transport';
import { CHR, SVC } from '../protocols/uuids';
import { encodeHeartRateMeasurement } from '../protocols/hrs';
import { dv } from '../util/bytes';
import type { SimTrainer } from './sim';

export class SimHeartRateStrap implements BleDevice {
  readonly id = 'sim-hr';
  readonly name = 'SIM HRM';
  bpm = 70;
  private connected = false;
  private subs = new Set<(v: DataView) => void>();
  private discListeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly trainer?: SimTrainer) {}

  private readonly char: GattCharacteristic = {
    uuid: CHR.hrMeasurement,
    serviceUuid: SVC.heartRate,
    properties: { ...NO_PROPS, notify: true },
    read: async () => { throw new Error('NotSupportedError: read'); },
    write: async () => { throw new Error('NotSupportedError: write'); },
    subscribe: async (cb: (v: DataView) => void): Promise<Unsubscribe> => {
      if (!this.connected) throw new Error('NetworkError: not connected');
      this.subs.add(cb);
      return async () => { this.subs.delete(cb); };
    },
  };

  private readonly service: GattService = { uuid: SVC.heartRate, characteristics: async () => [this.char] };

  async connect() {
    this.connected = true;
    this.timer ??= setInterval(() => this.tick(), 1000);
  }
  disconnect() { this.drop(); }
  isConnected() { return this.connected; }
  onDisconnected(cb: () => void) {
    this.discListeners.add(cb);
    return () => this.discListeners.delete(cb);
  }
  async services() {
    if (!this.connected) throw new Error('NetworkError: not connected');
    return [this.service];
  }

  drop() {
    if (!this.connected) return;
    this.connected = false;
    clearInterval(this.timer);
    this.timer = undefined;
    this.subs.clear();
    for (const l of this.discListeners) l();
  }

  private tick() {
    const goal = 70 + (this.trainer?.measuredW ?? 0) * 0.3;
    this.bpm += (goal - this.bpm) * 0.1;
    for (const s of this.subs) s(dv(encodeHeartRateMeasurement(this.bpm)));
  }
}
