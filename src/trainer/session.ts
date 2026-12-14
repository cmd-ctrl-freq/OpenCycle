/**
 * A connected trainer: discovers its characteristics, streams telemetry, owns the active
 * control driver and its scheduler, and reconnects by itself after a link drop, then takes
 * control again and re-applies the last target.
 */
import type { BleDevice, GattCharacteristic } from '../ble/transport';
import { CHR } from '../protocols/uuids';
import { CommandScheduler } from './scheduler';
import { createDriver, hasControlChar, type ControlDriver } from './drivers';
import { Telemetry } from './telemetry';
import { CONTROL_PATHS, type ControlPath } from './types';

export type SessionState = 'connecting' | 'ready' | 'reconnecting' | 'lost' | 'closed';

export interface SessionInfo {
  name?: string;
  firmware?: string;
  /** Control paths this trainer exposes, in preference order. */
  paths: ControlPath[];
}

export interface SessionOptions {
  reconnectAttempts?: number;
  /** Re-send the current target this often (0 = never). */
  refreshMs?: number;
  log?: (msg: string) => void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class TrainerSession {
  state: SessionState = 'connecting';
  readonly info: SessionInfo = { paths: [] };
  readonly telemetry = new Telemetry();
  /** Link drops seen so far. */
  drops = 0;

  private driver?: ControlDriver;
  private path?: ControlPath;
  private scheduler?: CommandScheduler;
  private desired?: number;
  private chars: GattCharacteristic[] = [];
  private stateListeners = new Set<(s: SessionState) => void>();
  private offDisconnect?: () => void;
  private closing = false;

  constructor(readonly device: BleDevice, private readonly opts: SessionOptions = {}) {}

  get activePath(): ControlPath | undefined { return this.path; }
  get target(): number | undefined { return this.desired; }
  /** The last target the trainer refused (cleared once a target is accepted). Shown to the rider. */
  refused?: { watts: number; detail: string };

  onState(cb: (s: SessionState) => void): () => void {
    this.stateListeners.add(cb);
    return () => this.stateListeners.delete(cb);
  }

  /** Connects and takes control via `path`, or the first path the trainer offers. */
  async open(path?: ControlPath): Promise<void> {
    this.offDisconnect = this.device.onDisconnected(() => void this.handleDisconnect());
    await this.connectAndDiscover();
    const fw = this.chars.find((c) => c.uuid === CHR.firmwareRevision);
    if (fw) {
      try {
        this.info.firmware = new TextDecoder().decode(await fw.read()).replace(/\0+$/, '');
      } catch { /* optional */ }
    }
    const chosen = path ?? this.info.paths[0];
    if (!chosen) throw new Error('This trainer exposes no control path OpenCycle knows (FTMS, Wahoo, CycleOps).');
    await this.usePath(chosen);
    this.setState('ready');
  }

  /** Switches control path. The old path's brake is released first. */
  async usePath(path: ControlPath, releaseOld = true): Promise<void> {
    const old = this.driver;
    this.scheduler?.stop();
    this.driver = undefined;
    // Until the new path is in control there is none: activePath must not claim the old one, or a caller
    // that wants the old path back would skip usePath() and send to a driver that no longer exists.
    this.path = undefined;
    if (old) {
      if (releaseOld) await old.release().catch(() => undefined);
      await old.close().catch(() => undefined);
    }
    const d = createDriver(path, this.chars);
    if (!d) throw new Error(`${path} control is not available on this trainer`);
    let r;
    try {
      r = await d.init();
    } catch (e) {
      await d.close().catch(() => undefined); // don't leak its control-point subscription
      throw e;
    }
    this.log(`${path} init: ${r.detail}`);
    if (!r.ok) {
      await d.close();
      throw new Error(`${path} refused control: ${r.detail}`);
    }
    this.driver = d;
    this.path = path;
    this.scheduler = new CommandScheduler((w) => this.send(w), d.minIntervalMs, this.opts.refreshMs ?? 10_000);
    this.scheduler.set(this.desired);
  }

  /** Sets the ERG target in watts; undefined releases the brake. */
  setTarget(watts: number | undefined): void {
    this.desired = watts === undefined ? undefined : Math.round(watts);
    this.scheduler?.set(this.desired);
  }

  /** Releases the brake immediately, skipping the scheduler's spacing. */
  async releaseNow(): Promise<void> {
    this.desired = undefined;
    this.scheduler?.markSent(undefined);
    const d = this.driver;
    if (d && this.state === 'ready') {
      const r = await d.release().catch((e) => ({ ok: false, detail: String(e) }));
      this.log(`${d.path} release (now): ${r.detail}`);
      // Not released after all: let the scheduler keep retrying until the trainer takes it.
      if (!r.ok && this.driver === d) this.scheduler?.invalidate();
    }
  }

  async close(release = true): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    this.scheduler?.stop();
    const d = this.driver;
    if (d && release && this.device.isConnected()) await d.release().catch(() => undefined);
    await d?.close().catch(() => undefined);
    await this.telemetry.detach();
    this.offDisconnect?.();
    this.device.disconnect();
    this.setState('closed');
  }

  private log(msg: string) { this.opts.log?.(msg); }

  private setState(s: SessionState) {
    if (this.state === s || this.state === 'closed') return; // closed is final
    this.state = s;
    for (const l of this.stateListeners) l(s);
  }

  private async connectAndDiscover() {
    if (!this.device.isConnected()) await this.device.connect();
    const chars: GattCharacteristic[] = [];
    for (const s of await this.device.services()) {
      try {
        chars.push(...(await s.characteristics()));
      } catch { /* some services are blocklisted in browsers */ }
    }
    this.chars = chars;
    this.info.name = this.device.name;
    this.info.paths = CONTROL_PATHS.filter((p) => hasControlChar(p, chars));
    await this.telemetry.attach(chars);
  }

  private async send(watts: number | undefined): Promise<boolean> {
    const d = this.driver;
    if (!d || this.state === 'reconnecting' || this.state === 'lost' || this.state === 'closed') return false;
    const r = watts === undefined ? await d.release() : await d.setTargetPower(watts);
    this.log(`${d.path} ${watts === undefined ? 'release' : `target ${watts} W`}: ${r.detail}`);
    if (watts !== undefined) {
      if (r.ok) this.refused = undefined;
      else if (r.refused) {
        // Retrying every 500 ms won't change the answer: count it as sent (the 10 s refresh still tries
        // again) and let the UI say so. A refused *release* keeps being retried.
        this.refused = { watts, detail: r.detail };
        return true;
      }
    }
    return r.ok;
  }

  private async handleDisconnect() {
    if (this.closing || this.state === 'reconnecting') return;
    this.drops++;
    this.setState('reconnecting');
    this.scheduler?.stop();
    const path = this.path;
    const attempts = this.opts.reconnectAttempts ?? 10;
    for (let i = 1; i <= attempts; i++) {
      await sleep(Math.min(1000 * i, 5000));
      if (this.closing) return;
      try {
        this.log(`reconnect attempt ${i}`);
        await this.connectAndDiscover();
        // The old driver's subscriptions died with the link; don't try to release through it.
        if (path) await this.usePath(path, false);
        if (this.closing) {
          // close() ran while this attempt was connecting: undo it instead of coming back "ready".
          this.scheduler?.stop();
          await this.driver?.close().catch(() => undefined);
          this.device.disconnect();
          return;
        }
        this.setState('ready');
        // Trainers keep their last target across a link drop. With no target wanted (e.g. STOP was
        // pressed while disconnected), release explicitly: the scheduler would see nothing to send.
        if (this.desired === undefined && this.driver) {
          const r = await this.driver.release().catch((e) => ({ ok: false, detail: String(e) }));
          this.log(`${this.driver.path} release after reconnect: ${r.detail}`);
        }
        this.log(`reconnected; target ${this.desired ?? 'released'}`);
        return;
      } catch (e) {
        this.log(`reconnect attempt ${i} failed: ${String(e)}`);
      }
    }
    this.setState('lost');
  }
}
