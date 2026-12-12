/**
 * A heart rate strap, connected alongside the trainer. Reconnects by itself after a drop.
 * Many straps also allow only one connection: close the watch/phone app that uses it.
 */
import type { BleDevice, GattCharacteristic, Unsubscribe } from '../ble/transport';
import { CHR } from '../protocols/uuids';
import { parseHeartRateMeasurement } from '../protocols/hrs';

export type HrState = 'connecting' | 'ready' | 'reconnecting' | 'lost' | 'closed';
export const HR_STALE_MS = 5000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HeartRateMonitor {
  state: HrState = 'connecting';
  private last?: { bpm: number; at: number };
  private unsub?: Unsubscribe;
  private offDisconnect?: () => void;
  private closing = false;
  private listeners = new Set<(s: HrState) => void>();

  constructor(readonly device: BleDevice, private readonly reconnectAttempts = 20) {}

  get name(): string | undefined { return this.device.name; }

  onState(cb: (s: HrState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async open(): Promise<void> {
    this.offDisconnect = this.device.onDisconnected(() => void this.handleDisconnect());
    await this.attach();
    this.setState('ready');
  }

  /** Latest heart rate, or undefined if the strap has been quiet for HR_STALE_MS. */
  current(now = performance.now()): number | undefined {
    return this.last && now - this.last.at <= HR_STALE_MS ? this.last.bpm : undefined;
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    this.offDisconnect?.();
    await this.unsub?.().catch(() => undefined);
    this.device.disconnect();
    this.setState('closed');
  }

  private setState(s: HrState) {
    if (this.state === s) return;
    this.state = s;
    for (const l of this.listeners) l(s);
  }

  private async attach() {
    if (!this.device.isConnected()) await this.device.connect();
    let chr: GattCharacteristic | undefined;
    for (const s of await this.device.services()) {
      chr = (await s.characteristics()).find((c) => c.uuid === CHR.hrMeasurement);
      if (chr) break;
    }
    if (!chr) throw new Error('This device has no heart rate measurement.');
    this.unsub = await chr.subscribe((v) => {
      try {
        const m = parseHeartRateMeasurement(v);
        // 0 bpm, or a strap reporting no skin contact, is not a heart rate.
        if (m.bpm > 0 && m.contact !== false) this.last = { bpm: m.bpm, at: performance.now() };
      } catch { /* malformed */ }
    });
  }

  private async handleDisconnect() {
    if (this.closing || this.state === 'reconnecting') return;
    this.setState('reconnecting');
    for (let i = 1; i <= this.reconnectAttempts; i++) {
      await sleep(Math.min(1000 * i, 5000));
      if (this.closing) return;
      try {
        await this.attach();
        this.setState('ready');
        return;
      } catch { /* try again */ }
    }
    this.setState('lost');
  }
}
