import type { GattCharacteristic, Unsubscribe } from '../ble/transport';

/**
 * A write + indicate control characteristic used request/response style. Requests are
 * serialized: FTMS forbids a new control point write before the previous one is answered,
 * and the other paths behave better that way too.
 */
export class ControlChannel {
  private waiters = new Set<(v: DataView) => boolean>();
  private tail: Promise<unknown> = Promise.resolve();
  private unsub?: Unsubscribe;

  constructor(readonly chr: GattCharacteristic) {}

  async open(): Promise<void> {
    if (this.unsub) return;
    this.unsub = await this.chr.subscribe((v) => {
      for (const w of [...this.waiters]) if (w(v)) this.waiters.delete(w);
    });
  }

  /** Writes `cmd` and resolves with the first indication `accept` claims, or undefined on timeout. */
  request(cmd: Uint8Array, accept: (v: DataView) => boolean, timeoutMs: number): Promise<DataView | undefined> {
    const run = () =>
      new Promise<DataView | undefined>((resolve, reject) => {
        const waiter = (v: DataView) => {
          if (!accept(v)) return false;
          clearTimeout(timer);
          resolve(v);
          return true;
        };
        const timer = setTimeout(() => {
          this.waiters.delete(waiter);
          resolve(undefined);
        }, timeoutMs);
        this.waiters.add(waiter);
        this.chr.write(cmd).catch((e) => {
          clearTimeout(timer);
          this.waiters.delete(waiter);
          reject(e);
        });
      });
    const next = this.tail.then(run, run);
    this.tail = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {
    const u = this.unsub;
    this.unsub = undefined;
    this.waiters.clear();
    if (u) await u().catch(() => undefined);
  }
}
