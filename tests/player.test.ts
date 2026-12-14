import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkoutPlayer } from '../src/ride/player';
import { TrainerSession } from '../src/trainer/session';
import type { Workout } from '../src/workout/types';
import { advance, runningSim, useFakeClock } from './helpers';

beforeEach(useFakeClock);
afterEach(() => vi.useRealTimers());

const W: Workout = {
  id: 't', name: 'Test', source: 'builtin', cues: [{ atS: 65, text: 'Halfway-ish' }],
  segments: [
    { durationS: 60, kind: 'steady', unit: 'ftp', start: 0.5, end: 0.5 },
    { durationS: 60, kind: 'ramp', unit: 'ftp', start: 0.5, end: 0.7 },
    { durationS: 30, kind: 'free', unit: 'ftp' },
    { durationS: 30, kind: 'steady', unit: 'watts', start: 150, end: 150 },
  ],
};

async function setup(cadence = 85) {
  const sim = runningSim();
  sim.cadenceRpm = cadence;
  const session = new TrainerSession(sim);
  await session.open();
  const player = new WorkoutPlayer(session, W, { ftpW: 200 });
  const done = player.run();
  done.catch(() => undefined);
  return { sim, session, player, done, async close() { await session.close(); sim.stop(); } };
}

describe('WorkoutPlayer on the simulated H3', () => {
  it('waits for a sustained cadence before starting the clock and the brake', async () => {
    const t = await setup(0);
    await advance(20_000);
    expect(t.player.view.status).toBe('waiting-spin');
    expect(t.player.view.elapsedS).toBe(0);
    expect(t.sim.targetW).toBeUndefined();
    t.sim.cadenceRpm = 85;
    await advance(2000);
    expect(t.player.view.status).toBe('waiting-spin'); // not held long enough yet
    await advance(3000);
    expect(t.player.view.status).toBe('riding');
    expect(t.sim.targetW).toBe(100);
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('plays the whole workout: steady, ramp, free, absolute watts', async () => {
    const t = await setup();
    await advance(3500); // start gate
    await advance(30_000);
    expect(t.sim.targetW).toBe(100);
    await advance(60_000); // mid-ramp: 30 s into 100->140 W
    expect(t.sim.targetW).toBeGreaterThanOrEqual(118);
    expect(t.sim.targetW).toBeLessThanOrEqual(122);
    await advance(40_000); // free ride
    expect(t.player.view.target).toBeUndefined();
    expect(t.sim.targetW).toBeUndefined();
    await advance(30_000); // watts segment
    expect(t.sim.targetW).toBe(150);
    await advance(30_000);
    const s = await t.done;
    await advance(1000);
    expect(s.status).toBe('finished');
    expect(s.elapsedS).toBe(180);
    expect(s.avgPowerW).toBeGreaterThan(80);
    expect(s.workKj).toBeGreaterThan(10);
    expect(s.samples.length).toBeGreaterThanOrEqual(170);
    expect(t.sim.targetW).toBeUndefined(); // released at the end
    await t.close();
  });

  it('intensity scales targets, within 50-150%', async () => {
    const t = await setup();
    await advance(5000);
    t.player.adjust(+0.1);
    await advance(1000);
    expect(t.sim.targetW).toBe(110);
    for (let i = 0; i < 20; i++) t.player.adjust(-0.05);
    expect(t.player.view.intensity).toBe(0.5);
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('pause releases the brake and freezes the clock; resume waits for spinning', async () => {
    const t = await setup();
    await advance(10_000);
    t.player.pause();
    await advance(1000);
    const frozen = t.player.view.elapsedS;
    expect(t.sim.targetW).toBeUndefined();
    await advance(30_000);
    expect(t.player.view.elapsedS).toBe(frozen);
    t.sim.cadenceRpm = 0;
    t.player.resume();
    await advance(5000);
    expect(t.player.view.status).toBe('waiting-spin');
    expect(t.sim.targetW).toBeUndefined();
    t.sim.cadenceRpm = 85;
    await advance(4000);
    expect(t.player.view.status).toBe('riding');
    expect(t.sim.targetW).toBe(100);
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('releases the brake when cadence collapses and resumes by itself', async () => {
    const t = await setup();
    await advance(10_000);
    t.sim.cadenceRpm = 20;
    await advance(6000);
    expect(t.player.view.status).toBe('waiting-spin');
    expect(t.sim.targetW).toBeUndefined();
    t.sim.cadenceRpm = 85;
    await advance(4000);
    expect(t.player.view.status).toBe('riding');
    expect(t.sim.targetW).toBe(100);
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('releases the brake when cadence readings stop arriving', async () => {
    const t = await setup();
    await advance(10_000);
    expect(t.sim.targetW).toBe(100);
    t.sim.stop(); // still connected, but no more notifications
    await advance(10_000);
    expect(t.player.view.status).toBe('waiting-spin');
    expect(t.sim.targetW).toBeUndefined();
    t.player.end();
    await advance(500);
    await t.done;
    await t.session.close();
  });

  it('tells the rider when the trainer refuses the target, and clears it once one is accepted', async () => {
    const sim = runningSim({ minPowerW: 105 }); // the first segment asks for 100 W
    sim.cadenceRpm = 85;
    const session = new TrainerSession(sim);
    await session.open();
    const player = new WorkoutPlayer(session, W, { ftpW: 200 });
    const done = player.run();
    await advance(6000);
    expect(player.view.status).toBe('riding');
    expect(player.view.message).toMatch(/refused 100 W/);
    player.adjust(+0.05); // 105 W: accepted
    await advance(2000);
    expect(sim.targetW).toBe(105);
    expect(player.view.message).toBeUndefined();
    player.end();
    await advance(500);
    await done;
    await session.close();
    sim.stop();
  });

  it('skip jumps to the next segment', async () => {
    const t = await setup();
    await advance(5000);
    t.player.skip();
    await advance(500);
    expect(t.player.view.position?.index).toBe(1);
    expect(Math.round(t.player.view.elapsedS)).toBe(60);
    // ridden time keeps counting real time: the skip doesn't add the skipped minute
    expect(t.player.view.riddenS).toBeLessThan(10);
    t.player.end();
    await advance(500);
    const s = await t.done;
    expect(s.riddenS).toBeLessThan(10);
    expect(s.elapsedS).toBe(60);
    await t.close();
  });

  it('freezes the clock while reconnecting and re-applies the target after', async () => {
    const t = await setup();
    await advance(10_000);
    t.sim.drop();
    await advance(500);
    expect(t.player.view.status).toBe('reconnecting');
    const at = t.player.view.elapsedS;
    await advance(400); // still inside the first second: no reconnect attempt yet
    expect(t.player.view.status).toBe('reconnecting');
    expect(t.player.view.elapsedS).toBe(at);
    await advance(5000);
    expect(t.player.view.status).toBe('riding');
    expect(t.sim.targetW).toBe(100);
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('after a reconnect, waits for the rider to spin before the load comes back', async () => {
    const t = await setup();
    await advance(10_000);
    expect(t.sim.targetW).toBe(100);
    t.sim.drop();
    t.sim.cadenceRpm = 0; // the rider stopped during the outage
    await advance(8000);
    expect(t.player.view.status).toBe('waiting-spin');
    expect(t.player.view.message).toMatch(/Reconnected/);
    expect(t.sim.targetW).toBeUndefined(); // released, not 100 W at 0 rpm
    const at = t.player.view.elapsedS;
    await advance(5000);
    expect(t.player.view.elapsedS).toBe(at);
    t.sim.cadenceRpm = 85;
    await advance(4000);
    expect(t.player.view.status).toBe('riding');
    expect(t.sim.targetW).toBe(100);
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('a release that fails is retried until the trainer takes it', async () => {
    const t = await setup();
    await advance(10_000);
    expect(t.sim.targetW).toBe(100);
    const d = (t.session as unknown as { driver: { release: () => Promise<unknown> } }).driver;
    const real = d.release.bind(d);
    let fails = 1;
    d.release = () => (fails-- > 0 ? Promise.reject(new Error('NetworkError: GATT operation failed')) : real());
    t.player.pause();
    await advance(500);
    expect(fails).toBe(0); // the first release failed
    await advance(3000);
    expect(t.sim.targetW).toBeUndefined();
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });

  it('shows cues near their time', async () => {
    const t = await setup();
    await advance(3500 + 66_000);
    expect(t.player.view.cue).toBe('Halfway-ish');
    await advance(15_000);
    expect(t.player.view.cue).toBeUndefined();
    t.player.end();
    await advance(500);
    await t.done;
    await t.close();
  });
});
