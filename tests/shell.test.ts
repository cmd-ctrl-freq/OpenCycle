import { describe, expect, it } from 'vitest';
import { decodeId } from '../src/ui/links';
import { NO_WEB_BLUETOOTH, WebBluetoothTransport } from '../src/ble/webBluetooth';

describe('app shell', () => {
  it('decodes workout ids in links, and keeps a malformed one as it is', () => {
    expect(decodeId('user%3Aabc')).toBe('user:abc');
    expect(decodeId('%')).toBe('%');
    expect(decodeId('%E0%A4%A')).toBe('%E0%A4%A');
  });

  it('explains a missing Web Bluetooth instead of throwing a TypeError', async () => {
    await expect(new WebBluetoothTransport().requestDevice({ optionalServices: [], acceptAllDevices: true })).rejects.toThrow(NO_WEB_BLUETOOTH);
  });
});
