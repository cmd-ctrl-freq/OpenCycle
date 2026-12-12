import { vi } from 'vitest';
import { SimTrainer, type SimOptions } from '../src/ble/sim';

/** Fake timers that leave queueMicrotask real, so simulated indications still arrive. */
export function useFakeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
}

/** A simulator ticking on the (fake) timers. */
export function runningSim(opts: Partial<SimOptions> = {}): SimTrainer {
  const sim = new SimTrainer(opts);
  sim.start(100);
  return sim;
}

export const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
