import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandScheduler } from '../src/trainer/scheduler';
import { TrainerSession } from '../src/trainer/session';
import { CHR } from '../src/protocols/uuids';
import { advance, runningSim, useFakeClock } from './helpers';

beforeEach(useFakeClock);
afterEach(() => vi.useRealTimers());

describe('CommandScheduler', () => {
  it('sends at once, then coalesces rapid changes and respects the minimum interval', async () => {
    const sent: (number | undefined)[] = [];
    const s = new CommandScheduler(async (w) => { sent.push(w); return true; }, 1000);
    s.set(100);
    await advance(0);
    s.set(110);
    s.set(120);
    s.set(130);
    await advance(500);
    expect(sent).toEqual([100]);
    await advance(600);
    expect(sent).toEqual([100, 130]);
    s.stop();
  });

  it('retries a failed write and re-sends the target periodically', async () => {
    let fail = true;
    const sent: (number | undefined)[] = [];
    const s = new CommandScheduler(async (w) => { sent.push(w); return !fail; }, 500, 5000);
    s.set(150);
    await advance(0);
    fail = false;
    await advance(600);
    expect(sent).toEqual([150, 150]);
    await advance(5000);
    expect(sent).toEqual([150, 150, 150]);
    s.stop();
  });

  it('treats undefined as a release and does not send it when nothing was set', async () => {
    const sent: (number | undefined)[] = [];
    const s = new CommandScheduler(async (w) => { sent.push(w); return true; }, 100);
    s.set(undefined);
    await advance(200);
    expect(sent).toEqual([]);
    s.set(90);
    await advance(200);
    s.set(undefined);
    await advance(200);
    expect(sent).toEqual([90, undefined]);
    s.stop();
  });
});

describe('TrainerSession on the simulated H3', () => {
  it('prefers FTMS and sets the brake target through it', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    expect(session.info.paths).toEqual(['ftms', 'wahoo', 'cycleOps']);
    expect(session.info.firmware).toBe('31.064-sim');
    expect(session.activePath).toBe('ftms');
    session.setTarget(140);
    await advance(1000);
    expect(sim.targetW).toBe(140);
    const ftmsWrites = sim.writes.filter((w) => w.chr === CHR.ftmsControlPoint).map((w) => w.data[0]);
    expect(ftmsWrites).toEqual([0x00, 0x07, 0x05]); // requestControl, start, setTargetPower
    await session.close();
    expect(sim.targetW).toBeUndefined(); // released on close
    sim.stop();
  });

  it('streams merged telemetry: CPS power, FTMS cadence', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    session.setTarget(150);
    await advance(15_000);
    const r = session.telemetry.current();
    expect(r.powerW).toBeGreaterThan(140);
    expect(r.cadenceRpm).toBe(85);
    expect(session.telemetry.sources()).toEqual({ power: 'cps', cadence: 'ftms' });
    await session.close();
    sim.stop();
  });

  it('works through the Wahoo path, unlocking first', async () => {
    const sim = runningSim({ ftms: false });
    const session = new TrainerSession(sim);
    const opening = session.open();
    await advance(1000); // the unlock is followed by a settle delay
    await opening;
    expect(session.activePath).toBe('wahoo');
    session.setTarget(120);
    await advance(2000);
    expect(sim.targetW).toBe(120);
    expect(sim.writes.find((w) => w.chr === CHR.wahooTrainer)?.data[0]).toBe(0x20);
    await session.close();
    sim.stop();
  });

  it('switches path and releases the old one first', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    session.setTarget(130);
    await advance(1000);
    await session.usePath('cycleOps');
    await advance(4000);
    expect(session.activePath).toBe('cycleOps');
    expect(sim.writes.some((w) => w.chr === CHR.ftmsControlPoint && w.data[0] === 0x01)).toBe(true);
    expect(sim.targetW).toBe(130);
    await session.close();
    sim.stop();
  });

  it('reconnects after a drop, retakes control and re-applies the target', async () => {
    const sim = runningSim();
    const states: string[] = [];
    const session = new TrainerSession(sim);
    session.onState((s) => states.push(s));
    await session.open();
    session.setTarget(160);
    await advance(1000);
    sim.drop();
    sim.targetW = undefined; // pretend the trainer forgot the target
    await advance(5000);
    expect(states).toEqual(['ready', 'reconnecting', 'ready']);
    expect(session.drops).toBe(1);
    expect(sim.targetW).toBe(160);
    await session.close();
    sim.stop();
  });

  it('releases the brake after reconnecting if STOP was pressed while disconnected', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    session.setTarget(150);
    await advance(1000);
    sim.drop();
    await session.releaseNow(); // cannot reach the trainer right now
    sim.targetW = 150; // the trainer kept its target through the drop
    await advance(5000);
    expect(session.state).toBe('ready');
    expect(sim.targetW).toBeUndefined();
    await session.close();
    sim.stop();
  });

  it('a refused target is not hammered every 500 ms, and is reported until a target is accepted', async () => {
    const sim = runningSim({ minPowerW: 50 });
    const session = new TrainerSession(sim);
    await session.open();
    const targetWrites = () => sim.writes.filter((w) => w.chr === CHR.ftmsControlPoint && w.data[0] === 0x05).length;
    session.setTarget(30); // below the trainer's minimum: FTMS answers invalid parameter
    await advance(5000);
    expect(targetWrites()).toBe(1);
    expect(session.refused).toEqual({ watts: 30, detail: '0x05 -> invalidParameter' });
    await advance(6000); // the 10 s refresh still tries again, once
    expect(targetWrites()).toBe(2);
    session.setTarget(80);
    await advance(1000);
    expect(sim.targetW).toBe(80);
    expect(session.refused).toBeUndefined();
    await session.close();
    sim.stop();
  });

  it('closes a driver whose init throws, so its subscription does not leak', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    const wahoo = (await Promise.all((await sim.services()).map((s) => s.characteristics()))).flat()
      .find((c) => c.uuid === CHR.wahooTrainer)! as unknown as { subscribers: Set<unknown>; write: unknown };
    wahoo.write = async () => { throw new Error('NetworkError: write failed'); };
    await expect(session.usePath('wahoo')).rejects.toThrow('write failed');
    expect(wahoo.subscribers.size).toBe(0);
    // No path is in control now; switching back to FTMS works and drives the brake again.
    expect(session.activePath).toBeUndefined();
    await session.usePath('ftms');
    session.setTarget(120);
    await advance(1000);
    expect(sim.targetW).toBe(120);
    await session.close();
    sim.stop();
  });

  it('close() during a reconnect attempt stays closed', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim);
    await session.open();
    // close() completes after the attempt has taken control but before it reports "ready".
    const usePath = session.usePath.bind(session);
    session.usePath = async (...a) => { await usePath(...a); await session.close(); };
    sim.drop();
    await advance(10_000);
    expect(session.state).toBe('closed');
    expect(sim.isConnected()).toBe(false);
    sim.stop();
  });

  it('gives up as "lost" when the trainer never comes back', async () => {
    const sim = runningSim();
    const session = new TrainerSession(sim, { reconnectAttempts: 2 });
    await session.open();
    sim.connect = async () => { throw new Error('NetworkError: unreachable'); };
    sim.drop();
    await advance(10_000);
    expect(session.state).toBe('lost');
    sim.stop();
  });
});
