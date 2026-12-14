import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GattQueue } from '../src/ble/webBluetooth';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('GattQueue', () => {
  it('runs operations one at a time, in order', async () => {
    const q = new GattQueue(1000);
    const order: string[] = [];
    const a = q.run(async () => { await new Promise((r) => setTimeout(r, 100)); order.push('a'); });
    const b = q.run(async () => { order.push('b'); });
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([a, b]);
    expect(order).toEqual(['a', 'b']);
  });

  it('a stuck operation times out and no longer blocks the next one', async () => {
    const q = new GattQueue(1000);
    const stuck = q.run(() => new Promise<void>(() => undefined)); // never settles
    stuck.catch(() => undefined);
    const after = q.run(async () => 'written');
    await vi.advanceTimersByTimeAsync(1000);
    await expect(stuck).rejects.toThrow(/timed out/);
    await expect(after).resolves.toBe('written');
  });

  it('a failed operation does not block the next one', async () => {
    const q = new GattQueue(1000);
    const bad = q.run(async () => { throw new Error('NetworkError'); });
    await expect(bad).rejects.toThrow('NetworkError');
    await expect(q.run(async () => 1)).resolves.toBe(1);
  });
});
