/**
 * One driver per control path. Each takes control of the trainer, sets an ERG power target
 * and releases the brake. They never decide *when* to send: that is the scheduler's job.
 */
import type { GattCharacteristic } from '../ble/transport';
import { CHR } from '../protocols/uuids';
import { FtmsResult, ftmsCommand, parseFtmsResponse } from '../protocols/ftms';
import { WAHOO_UNLOCK_SETTLE_MS, WahooOp, parseWahooResponse, wahooCommand } from '../protocols/wahoo';
import { CYCLEOPS_MIN_WRITE_INTERVAL_MS, CycleOpsMode, cycleOps, parseCycleOpsResponse } from '../protocols/cycleops';
import { ControlChannel } from './controlChannel';
import type { CommandResult, ControlPath } from './types';

export const RESPONSE_TIMEOUT_MS = 3000;

export interface ControlDriver {
  readonly path: ControlPath;
  /** Shortest gap the scheduler leaves between two target writes. */
  readonly minIntervalMs: number;
  /** Takes control. Must be called (again) after every (re)connect. */
  init(): Promise<CommandResult>;
  setTargetPower(watts: number): Promise<CommandResult>;
  /** Releases the brake (no ERG target). */
  release(): Promise<CommandResult>;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hex = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;

const CONTROL_CHAR: Record<ControlPath, string> = {
  ftms: CHR.ftmsControlPoint,
  wahoo: CHR.wahooTrainer,
  cycleOps: CHR.cycleOpsControl,
};

export function hasControlChar(path: ControlPath, chars: GattCharacteristic[]): boolean {
  return chars.some((c) => c.uuid === CONTROL_CHAR[path]);
}

export function createDriver(path: ControlPath, chars: GattCharacteristic[]): ControlDriver | undefined {
  const chr = chars.find((c) => c.uuid === CONTROL_CHAR[path]);
  if (!chr) return undefined;
  switch (path) {
    case 'ftms': return new FtmsDriver(chr);
    case 'wahoo': return new WahooDriver(chr);
    case 'cycleOps': return new CycleOpsDriver(chr);
  }
}

export class FtmsDriver implements ControlDriver {
  readonly path = 'ftms' as const;
  readonly minIntervalMs = 500;
  private readonly ch: ControlChannel;
  constructor(chr: GattCharacteristic) { this.ch = new ControlChannel(chr); }

  private async cmd(bytes: Uint8Array): Promise<CommandResult & { result?: number }> {
    const op = bytes[0];
    const v = await this.ch.request(bytes, (x) => parseFtmsResponse(x)?.requestOp === op, RESPONSE_TIMEOUT_MS);
    if (!v) return { ok: false, detail: `no response to ${hex(op)}` };
    const r = parseFtmsResponse(v)!;
    // 0x05 (control not permitted) is not a refusal: control can be taken back (see setTargetPower).
    const refused = r.result === 0x02 || r.result === 0x03 || r.result === 0x04;
    return { ok: r.result === 0x01, refused, result: r.result, detail: `${hex(op)} -> ${r.resultName}` };
  }

  async init(): Promise<CommandResult> {
    await this.ch.open();
    const r = await this.cmd(ftmsCommand.requestControl());
    if (!r.ok) return r;
    // Start/Resume is optional in the spec; some trainers answer opCodeNotSupported, which is fine.
    await this.cmd(ftmsCommand.start());
    return r;
  }

  async setTargetPower(watts: number): Promise<CommandResult> {
    let r = await this.cmd(ftmsCommand.setTargetPower(watts));
    if (r.result === 0x05) {
      // Control was lost (e.g. after a Reset or a trainer-side timeout): take it back once.
      const c = await this.cmd(ftmsCommand.requestControl());
      if (c.ok) r = await this.cmd(ftmsCommand.setTargetPower(watts));
      else r = { ...r, detail: `${r.detail}; re-request ${FtmsResult[c.result ?? 0] ?? c.detail}` };
    }
    return r;
  }

  release(): Promise<CommandResult> { return this.cmd(ftmsCommand.reset()); }
  close(): Promise<void> { return this.ch.close(); }
}

/**
 * Wahoo legacy path. Hammer units are known to ack the unlock; ERG acks are not guaranteed,
 * so a missing ack counts as "sent" and the bench test judges the brake by measured power.
 */
export class WahooDriver implements ControlDriver {
  readonly path = 'wahoo' as const;
  readonly minIntervalMs = 1000;
  private readonly ch: ControlChannel;
  constructor(chr: GattCharacteristic) { this.ch = new ControlChannel(chr); }

  private async cmd(bytes: Uint8Array): Promise<CommandResult> {
    const op = bytes[0];
    const v = await this.ch.request(bytes, (x) => x.byteLength >= 2 && x.getUint8(1) === op, RESPONSE_TIMEOUT_MS);
    if (!v) return { ok: true, detail: `${hex(op)} sent (no ack)` };
    const r = parseWahooResponse(v);
    return { ok: r.ok, detail: `${hex(op)} -> ${r.ok ? 'ack' : `status ${hex(r.raw[0] ?? 0)}`}` };
  }

  async init(): Promise<CommandResult> {
    await this.ch.open();
    const r = await this.cmd(wahooCommand.unlock());
    await sleep(WAHOO_UNLOCK_SETTLE_MS);
    return r;
  }
  setTargetPower(watts: number): Promise<CommandResult> { return this.cmd(wahooCommand.setErg(watts)); }
  release(): Promise<CommandResult> { return this.cmd(Uint8Array.of(WahooOp.setErgMode, 0, 0)); }
  close(): Promise<void> { return this.ch.close(); }
}

/** CycleOps proprietary path. Unverified on the H3; needs >= 3 s between writes. */
export class CycleOpsDriver implements ControlDriver {
  readonly path = 'cycleOps' as const;
  readonly minIntervalMs = CYCLEOPS_MIN_WRITE_INTERVAL_MS;
  private readonly ch: ControlChannel;
  constructor(chr: GattCharacteristic) { this.ch = new ControlChannel(chr); }

  private async cmd(bytes: Uint8Array, mode: number): Promise<CommandResult> {
    const v = await this.ch.request(bytes, (x) => parseCycleOpsResponse(x)?.mode === mode, RESPONSE_TIMEOUT_MS);
    if (!v) return { ok: false, detail: `mode ${mode}: no response` };
    const r = parseCycleOpsResponse(v)!;
    return { ok: true, detail: `mode ${mode} -> ${r.statusName}` };
  }

  async init(): Promise<CommandResult> {
    await this.ch.open();
    return { ok: true, detail: 'ready' };
  }
  setTargetPower(watts: number): Promise<CommandResult> { return this.cmd(cycleOps.manualPower(watts), CycleOpsMode.manualPower); }
  release(): Promise<CommandResult> { return this.cmd(cycleOps.headless(), CycleOpsMode.headless); }
  close(): Promise<void> { return this.ch.close(); }
}
