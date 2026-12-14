/**
 * Simulated smart trainer that speaks FTMS, CPS + Wahoo legacy, and CycleOps over the
 * Transport interface. Default behaviour mirrors what we expect of an H3; flags let tests
 * model the failure modes seen on Hammer units (e.g. CycleOps writes acked but ignored).
 *
 * Time is driven either by real timers (`start()`) or manually (`advance(ms)`) for tests.
 */
import { NO_PROPS, type BleDevice, type CharProps, type GattCharacteristic, type GattService, type RequestOptions, type Transport, type Unsubscribe } from './transport';
import { CHR, SVC } from '../protocols/uuids';
import { encodeFtmsResponse, encodeIndoorBikeData, FtmsOp } from '../protocols/ftms';
import { encodeCyclingPowerMeasurement } from '../protocols/cps';
import { WahooOp } from '../protocols/wahoo';
import { CycleOpsMode, encodeCycleOpsResponse } from '../protocols/cycleops';
import { dv } from '../util/bytes';
import { SimHeartRateStrap } from './simHr';

export interface SimOptions {
  name: string;
  ftms: boolean;
  wahoo: boolean;
  cycleOps: boolean;
  /** Whether each control path actually moves the brake (vs ack-and-ignore). */
  ftmsControls: boolean;
  wahooControls: boolean;
  cycleOpsControls: boolean;
  wahooRequiresUnlock: boolean;
  /** First-order brake response time constant. */
  brakeTauMs: number;
  notifyIntervalMs: number;
  noiseW: number;
  firmware: string;
  minPowerW: number;
  maxPowerW: number;
  /** Deterministic noise for tests. */
  seed: number;
}

export const H3_DEFAULTS: SimOptions = {
  name: 'SIM H3',
  ftms: true,
  wahoo: true,
  cycleOps: true,
  ftmsControls: true,
  wahooControls: true,
  cycleOpsControls: true,
  wahooRequiresUnlock: true,
  brakeTauMs: 1800,
  notifyIntervalMs: 1000,
  noiseW: 3,
  firmware: '31.064-sim',
  minPowerW: 0,
  maxPowerW: 2000,
  seed: 42,
};

const p = (o: Partial<CharProps>): CharProps => ({ ...NO_PROPS, ...o });

type Handler = (data: Uint8Array) => void;

class SimChar implements GattCharacteristic {
  subscribers = new Set<(v: DataView) => void>();
  constructor(
    readonly serviceUuid: string,
    readonly uuid: string,
    readonly properties: CharProps,
    private readonly device: SimTrainer,
    private readonly value?: () => Uint8Array,
    private readonly onWrite?: Handler,
  ) {}
  async read(): Promise<DataView> {
    this.device.assertConnected();
    if (!this.properties.read || !this.value) throw new Error('NotSupportedError: read');
    return dv(this.value());
  }
  async write(data: Uint8Array): Promise<void> {
    this.device.assertConnected();
    if (!this.properties.write && !this.properties.writeWithoutResponse) throw new Error('NotSupportedError: write');
    const copy = data.slice();
    this.device.writes.push({ chr: this.uuid, data: copy, at: this.device.now });
    // Responses arrive asynchronously, like a real indication.
    queueMicrotask(() => this.onWrite?.(copy));
  }
  async subscribe(cb: (v: DataView) => void): Promise<Unsubscribe> {
    this.device.assertConnected();
    if (!this.properties.notify && !this.properties.indicate) throw new Error('NotSupportedError: notify');
    this.subscribers.add(cb);
    return async () => { this.subscribers.delete(cb); };
  }
  emit(data: Uint8Array) {
    for (const s of this.subscribers) s(dv(data.slice()));
  }
}

class SimService implements GattService {
  constructor(readonly uuid: string, readonly chars: SimChar[]) {}
  async characteristics() { return this.chars; }
}

export class SimTrainer implements BleDevice {
  readonly opts: SimOptions;
  readonly id = 'sim-trainer';
  now = 0;
  /** Rider inputs. */
  cadenceRpm = 85;
  freeRidePowerW = 120;
  /** Brake state. */
  targetW: number | undefined;
  measuredW = 0;
  /** Full history of writes, for assertions. */
  writes: { chr: string; data: Uint8Array; at: number }[] = [];

  private connected = false;
  private discListeners = new Set<() => void>();
  private ftmsHasControl = false;
  private wahooUnlocked = false;
  private sinceNotify = 0;
  private crankRevs = 0;
  private crankFrac = 0;
  private rng: number;
  private timer?: ReturnType<typeof setInterval>;
  private svcs: SimService[];
  private chars = new Map<string, SimChar>();

  constructor(opts: Partial<SimOptions> = {}) {
    this.opts = { ...H3_DEFAULTS, ...opts };
    this.rng = this.opts.seed;
    this.svcs = this.buildGatt();
  }

  get name() { return this.opts.name; }

  // ---- BleDevice ----
  async connect() { this.connected = true; }
  disconnect() { this.drop(); }
  isConnected() { return this.connected; }
  onDisconnected(cb: () => void) {
    this.discListeners.add(cb);
    return () => this.discListeners.delete(cb);
  }
  async services(): Promise<GattService[]> {
    this.assertConnected();
    return this.svcs;
  }
  assertConnected() {
    if (!this.connected) throw new Error('NetworkError: not connected');
  }

  /** Simulates a link loss. Like real trainers, the brake keeps its last target. */
  drop() {
    if (!this.connected) return;
    this.connected = false;
    this.ftmsHasControl = false;
    this.wahooUnlocked = false;
    for (const c of this.chars.values()) c.subscribers.clear();
    for (const l of this.discListeners) l();
  }

  // ---- time ----
  start(stepMs = 100) {
    this.stop();
    this.timer = setInterval(() => this.advance(stepMs), stepMs);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  advance(ms: number) {
    const steps = Math.max(1, Math.round(ms / 100));
    const dt = ms / steps;
    for (let i = 0; i < steps; i++) this.step(dt);
  }

  private step(dt: number) {
    this.now += dt;
    const desired = this.cadenceRpm <= 0 ? 0 : (this.targetW ?? this.freeRidePowerW);
    const a = 1 - Math.exp(-dt / this.opts.brakeTauMs);
    this.measuredW += (desired - this.measuredW) * a;
    const revs = (this.cadenceRpm / 60) * (dt / 1000) + this.crankFrac;
    this.crankRevs += Math.floor(revs);
    this.crankFrac = revs - Math.floor(revs);
    this.sinceNotify += dt;
    if (this.connected && this.sinceNotify >= this.opts.notifyIntervalMs) {
      this.sinceNotify = 0;
      this.notifyData();
    }
  }

  private noise(): number {
    // xorshift32 for repeatable noise
    let x = this.rng;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rng = x >>> 0;
    return ((this.rng / 0xffffffff) * 2 - 1) * this.opts.noiseW;
  }

  private notifyData() {
    const power = this.cadenceRpm <= 0 ? 0 : Math.max(0, this.measuredW + this.noise());
    const speedKmh = this.cadenceRpm * 0.35;
    const eventTime = Math.round((this.now / 1000) * 1024);
    this.chars.get(CHR.cpMeasurement)?.emit(encodeCyclingPowerMeasurement({ powerW: power, crankRevs: this.crankRevs, crankEventTime: eventTime }));
    this.chars.get(CHR.indoorBikeData)?.emit(encodeIndoorBikeData({ speedKmh, cadenceRpm: this.cadenceRpm, powerW: power }));
  }

  // ---- GATT model ----
  private add(svc: string, chr: string, props: CharProps, value?: () => Uint8Array, onWrite?: Handler): SimChar {
    const c = new SimChar(svc, chr, props, this, value, onWrite);
    this.chars.set(chr, c);
    return c;
  }

  private buildGatt(): SimService[] {
    const o = this.opts;
    const text = (s: string) => () => new TextEncoder().encode(s);
    const out: SimService[] = [];
    out.push(new SimService(SVC.deviceInfo, [
      this.add(SVC.deviceInfo, CHR.manufacturerName, p({ read: true }), text('Saris (sim)')),
      this.add(SVC.deviceInfo, CHR.modelNumber, p({ read: true }), text('H3-sim')),
      this.add(SVC.deviceInfo, CHR.firmwareRevision, p({ read: true }), text(o.firmware)),
    ]));

    const cps = [
      this.add(SVC.cyclingPower, CHR.cpMeasurement, p({ notify: true })),
      this.add(SVC.cyclingPower, CHR.cpFeature, p({ read: true }), () => Uint8Array.of(0x08, 0, 0, 0)),
      this.add(SVC.cyclingPower, CHR.sensorLocation, p({ read: true }), () => Uint8Array.of(0x0d)),
    ];
    if (o.wahoo) cps.push(this.add(SVC.cyclingPower, CHR.wahooTrainer, p({ write: true, indicate: true }), undefined, (d) => this.onWahoo(d)));
    out.push(new SimService(SVC.cyclingPower, cps));

    if (o.ftms) {
      out.push(new SimService(SVC.fitnessMachine, [
        // cadence + power measurement; power target + indoor bike simulation + spin down
        this.add(SVC.fitnessMachine, CHR.ftmsFeature, p({ read: true }), () => Uint8Array.of(0x02, 0x40, 0, 0, 0x08, 0xa0, 0, 0)),
        this.add(SVC.fitnessMachine, CHR.indoorBikeData, p({ notify: true })),
        this.add(SVC.fitnessMachine, CHR.supportedPowerRange, p({ read: true }), () => {
          const b = new Uint8Array(6);
          const v = new DataView(b.buffer);
          v.setInt16(0, o.minPowerW, true); v.setInt16(2, o.maxPowerW, true); v.setUint16(4, 1, true);
          return b;
        }),
        this.add(SVC.fitnessMachine, CHR.ftmsControlPoint, p({ write: true, indicate: true }), undefined, (d) => this.onFtms(d)),
        this.add(SVC.fitnessMachine, CHR.machineStatus, p({ notify: true })),
      ]));
    }

    if (o.cycleOps) {
      out.push(new SimService(SVC.cycleOps, [
        this.add(SVC.cycleOps, CHR.cycleOpsControl, p({ write: true, indicate: true }), undefined, (d) => this.onCycleOps(d)),
      ]));
    }
    return out;
  }

  private onFtms(d: Uint8Array) {
    const cp = this.chars.get(CHR.ftmsControlPoint)!;
    if (cp.subscribers.size === 0) return; // spec: no indication enabled -> no response possible
    const op = d[0];
    const reply = (result: number) => cp.emit(encodeFtmsResponse(op, result));
    switch (op) {
      case FtmsOp.requestControl:
        this.ftmsHasControl = true;
        return reply(0x01);
      case FtmsOp.reset:
        if (!this.ftmsHasControl) return reply(0x05);
        this.targetW = undefined;
        this.ftmsHasControl = false;
        return reply(0x01);
      case FtmsOp.startOrResume:
      case FtmsOp.stopOrPause:
        if (!this.ftmsHasControl) return reply(0x05);
        if (op === FtmsOp.stopOrPause && d[1] === 1) this.targetW = undefined;
        return reply(0x01);
      case FtmsOp.setTargetPower: {
        if (!this.ftmsHasControl) return reply(0x05);
        const w = new DataView(d.buffer, d.byteOffset).getInt16(1, true);
        if (w < this.opts.minPowerW || w > this.opts.maxPowerW) return reply(0x03);
        if (this.opts.ftmsControls) this.targetW = w;
        return reply(0x01);
      }
      default:
        return reply(0x02);
    }
  }

  private onWahoo(d: Uint8Array) {
    const c = this.chars.get(CHR.wahooTrainer)!;
    const op = d[0];
    if (op === WahooOp.unlock && d[1] === 0xee && d[2] === 0xfc) {
      this.wahooUnlocked = true;
    } else if (op === WahooOp.setErgMode && d.length >= 3) {
      const w = d[1] | (d[2] << 8);
      const allowed = this.wahooUnlocked || !this.opts.wahooRequiresUnlock;
      if (allowed && this.opts.wahooControls) this.targetW = w === 0 ? undefined : w;
    }
    c.emit(Uint8Array.of(0x01, op));
  }

  private onCycleOps(d: Uint8Array) {
    const c = this.chars.get(CHR.cycleOpsControl)!;
    if (d.length < 10 || d[0] !== 0x00 || d[1] !== 0x10) return;
    const v = new DataView(d.buffer, d.byteOffset);
    const mode = d[2];
    const p1 = v.getInt16(3, true);
    const p2 = v.getInt16(5, true);
    if (this.opts.cycleOpsControls) {
      if (mode === CycleOpsMode.manualPower) this.targetW = p1;
      if (mode === CycleOpsMode.headless) this.targetW = undefined;
    }
    c.emit(encodeCycleOpsResponse(mode, p1, p2, 0x00));
  }
}

export class SimTransport implements Transport {
  readonly kind = 'sim' as const;
  readonly trainer: SimTrainer;
  readonly hr: SimHeartRateStrap;
  constructor(opts: Partial<SimOptions> = {}, autoRun = true) {
    this.trainer = new SimTrainer(opts);
    this.hr = new SimHeartRateStrap(this.trainer);
    if (autoRun) this.trainer.start();
  }
  async isAvailable() { return true; }
  async requestDevice(opts: RequestOptions): Promise<BleDevice> {
    return opts.services?.includes(SVC.heartRate) ? this.hr : this.trainer;
  }
  canRemember() { return true; }
  async rememberedDevice(id: string): Promise<BleDevice | undefined> {
    return [this.trainer, this.hr].find((d) => d.id === id);
  }
}
