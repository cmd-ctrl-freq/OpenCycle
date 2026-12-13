/**
 * Tier 1 probe: discover everything the trainer exposes and check which control paths
 * answer, WITHOUT applying any load. Works on any Transport so it is unit-tested on the sim.
 */
import type { BleDevice, GattCharacteristic, Unsubscribe } from '../ble/transport';
import { describeProps } from '../ble/transport';
import { CaptureRecorder, recordDevice } from '../ble/capture';
import { CHR, SVC, uuidName } from '../protocols/uuids';
import { ftmsCommand, parseFtmsFeature, parseFtmsResponse, parseSupportedPowerRange } from '../protocols/ftms';
import { parseWahooResponse, wahooCommand } from '../protocols/wahoo';
import { cycleOps, parseCycleOpsResponse } from '../protocols/cycleops';
import { toHex } from '../util/bytes';

export type PathResult = 'absent' | 'answered' | 'rejected' | 'no-response' | 'error';

export interface ProbeSummary {
  deviceName?: string;
  manufacturer?: string;
  model?: string;
  firmware?: string;
  hardware?: string;
  software?: string;
  services: string[];
  ftmsFeatures?: ReturnType<typeof parseFtmsFeature>;
  powerRange?: ReturnType<typeof parseSupportedPowerRange>;
  notifyRates: Record<string, number>;
  control: { ftms: PathResult; wahoo: PathResult; cycleOps: PathResult };
  controlDetail: Record<string, string>;
  verdict: string;
}

export interface ProbeOptions {
  listenMs?: number;
  responseTimeoutMs?: number;
  /** Injected for tests; defaults to real timers. */
  wait?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

const realWait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runProbe(rawDevice: BleDevice, rec: CaptureRecorder, opts: ProbeOptions = {}): Promise<ProbeSummary> {
  const listenMs = opts.listenMs ?? 6000;
  const responseTimeoutMs = opts.responseTimeoutMs ?? 2500;
  const wait = opts.wait ?? realWait;
  const checkAbort = () => { if (opts.signal?.aborted) throw new Error('Probe aborted'); };

  const device = recordDevice(rawDevice, rec);
  const summary: ProbeSummary = {
    deviceName: device.name,
    services: [],
    notifyRates: {},
    control: { ftms: 'absent', wahoo: 'absent', cycleOps: 'absent' },
    controlDetail: {},
    verdict: '',
  };

  rec.mark('connect');
  if (!device.isConnected()) await device.connect();
  checkAbort();

  // 1. Enumerate GATT.
  rec.mark('enumerate');
  const services = await device.services();
  const chars: GattCharacteristic[] = [];
  rec.capture.gatt = [];
  for (const s of services) {
    let list: GattCharacteristic[] = [];
    try {
      list = await s.characteristics();
    } catch (e) {
      rec.error(`characteristics() failed for ${s.uuid}: ${String(e)}`);
    }
    chars.push(...list);
    summary.services.push(uuidName(s.uuid) ?? s.uuid);
    rec.capture.gatt.push({
      uuid: s.uuid,
      name: uuidName(s.uuid),
      chars: list.map((c) => ({ uuid: c.uuid, name: uuidName(c.uuid), props: c.properties })),
    });
    for (const c of list) rec.log(`  ${uuidName(s.uuid) ?? s.uuid} / ${uuidName(c.uuid) ?? c.uuid} (${describeProps(c.properties)})`);
  }
  checkAbort();

  // 2. Read everything readable and decode what we understand.
  rec.mark('read');
  const text = (v: DataView) => new TextDecoder().decode(v).replace(/\0+$/, '');
  for (const c of chars) {
    if (!c.properties.read) continue;
    try {
      const v = await c.read();
      switch (c.uuid) {
        case CHR.manufacturerName: summary.manufacturer = text(v); break;
        case CHR.modelNumber: summary.model = text(v); break;
        case CHR.firmwareRevision: summary.firmware = text(v); break;
        case CHR.hardwareRevision: summary.hardware = text(v); break;
        case CHR.softwareRevision: summary.software = text(v); break;
        case CHR.ftmsFeature: summary.ftmsFeatures = parseFtmsFeature(v); break;
        case CHR.supportedPowerRange: summary.powerRange = parseSupportedPowerRange(v); break;
      }
    } catch {
      /* logged by recorder; Web Bluetooth blocklists some characteristics */
    }
  }
  checkAbort();

  // 3. Subscribe to every notify/indicate characteristic, fanning values out to waiters.
  rec.mark('subscribe');
  const counts = new Map<string, number>();
  const waiters = new Map<string, Set<(v: DataView) => void>>();
  const unsubs: Unsubscribe[] = [];
  for (const c of chars) {
    if (!c.properties.notify && !c.properties.indicate) continue;
    try {
      unsubs.push(await c.subscribe((v) => {
        counts.set(c.uuid, (counts.get(c.uuid) ?? 0) + 1);
        for (const w of waiters.get(c.uuid) ?? []) w(v);
      }));
    } catch {
      /* logged */
    }
  }

  const awaitIndication = (chr: string, timeoutMs: number) =>
    new Promise<DataView | undefined>((resolve) => {
      const set = waiters.get(chr) ?? new Set();
      waiters.set(chr, set);
      let done = false;
      const fn = (v: DataView) => {
        if (done) return;
        done = true;
        set.delete(fn);
        resolve(v);
      };
      set.add(fn);
      void wait(timeoutMs).then(() => {
        if (done) return;
        done = true;
        set.delete(fn);
        resolve(undefined);
      });
    });

  const byUuid = (u: string) => chars.find((c) => c.uuid === u);
  let tookFtmsControl = false;

  // Steps 4-5 can be cut short (cancel, leaving the page, a dropped link): always hand FTMS control back
  // and unsubscribe, whatever happened.
  try {
    // 4. Passive listen to measure notification rates (nobody needs to pedal; zeros are fine).
    rec.mark(`listen ${listenMs}ms`);
    counts.clear();
    await wait(listenMs);
    for (const [u, n] of counts) summary.notifyRates[uuidName(u) ?? u] = Math.round((n / (listenMs / 1000)) * 100) / 100;
    checkAbort();

    // 5. Control handshakes. None of these commands applies resistance.
    const tryPath = async (
      key: 'ftms' | 'wahoo' | 'cycleOps',
      chrUuid: string,
      cmd: Uint8Array,
      interpret: (v: DataView) => { ok: boolean; detail: string },
    ) => {
      checkAbort();
      const c = byUuid(chrUuid);
      if (!c) return;
      rec.mark(`control:${key}`);
      try {
        const pending = awaitIndication(chrUuid, responseTimeoutMs);
        await c.write(cmd);
        const v = await pending;
        if (!v) {
          summary.control[key] = 'no-response';
          summary.controlDetail[key] = `no indication within ${responseTimeoutMs} ms`;
          return;
        }
        const r = interpret(v);
        summary.control[key] = r.ok ? 'answered' : 'rejected';
        summary.controlDetail[key] = `${r.detail} [${toHex(v)}]`;
      } catch (e) {
        summary.control[key] = 'error';
        summary.controlDetail[key] = String(e);
      }
    };

    await tryPath('ftms', CHR.ftmsControlPoint, ftmsCommand.requestControl(), (v) => {
      const r = parseFtmsResponse(v);
      return r ? { ok: r.result === 0x01, detail: `requestControl -> ${r.resultName}` } : { ok: false, detail: 'unexpected payload' };
    });
    tookFtmsControl = summary.control.ftms === 'answered';
    await tryPath('wahoo', CHR.wahooTrainer, wahooCommand.unlock(), (v) => {
      const r = parseWahooResponse(v);
      return { ok: r.ok, detail: `unlock -> ${r.ok ? 'ack' : 'non-success byte'} (op 0x${r.opcode.toString(16)})` };
    });
    await tryPath('cycleOps', CHR.cycleOpsControl, cycleOps.headless(), (v) => {
      const r = parseCycleOpsResponse(v);
      return r ? { ok: true, detail: `headless -> mode ${r.mode}, status ${r.statusName}` } : { ok: false, detail: 'unparsed response' };
    });

    checkAbort();
  } finally {
    // Give control back if we took it via FTMS (skipped if the link is already gone).
    if (tookFtmsControl && device.isConnected()) {
      const cp = byUuid(CHR.ftmsControlPoint)!;
      try {
        const pending = awaitIndication(CHR.ftmsControlPoint, responseTimeoutMs);
        await cp.write(ftmsCommand.reset());
        await pending;
      } catch {
        /* logged */
      }
    }
    if (!opts.signal?.aborted) await wait(500);
    for (const u of unsubs) await u().catch(() => undefined);
  }
  rec.mark('done');

  summary.verdict = verdict(summary, services.map((s) => s.uuid));
  rec.capture.summary = summary as unknown as Record<string, unknown>;
  return summary;
}

export function verdict(s: ProbeSummary, serviceUuids: string[]): string {
  const answered = (Object.keys(s.control) as (keyof ProbeSummary['control'])[]).filter((k) => s.control[k] === 'answered');
  const hasPower = serviceUuids.includes(SVC.cyclingPower) || serviceUuids.includes(SVC.fitnessMachine);
  if (!hasPower) return 'NO-GO: no power/fitness-machine service visible to this browser. Check that no other app is connected, then compare with nRF Connect.';
  if (answered.length === 0) return 'PARTIAL: power data visible, but no control path answered. Send the capture; we may need the Android path.';
  return `GO: trainer visible and ${answered.join(', ')} control answered. Ready for the bench test.`;
}
