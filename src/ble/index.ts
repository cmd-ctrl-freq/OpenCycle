import { SimTransport } from './sim';
import type { Transport } from './transport';
import { WebBluetoothTransport } from './webBluetooth';

/** `?sim=1` runs the whole app against the simulated trainer. */
export function isSimMode(): boolean {
  return new URLSearchParams(location.search).has('sim');
}

let cached: Transport | undefined;
export function getTransport(): Transport {
  cached ??= isSimMode() ? new SimTransport() : new WebBluetoothTransport();
  return cached;
}
