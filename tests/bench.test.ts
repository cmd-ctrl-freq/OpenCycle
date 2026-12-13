import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeTransition, judgePath, type Sample } from '../src/bench/analyze';
import { buildPlan, capW, planDurationMs, targets } from '../src/bench/plan';
import { BenchRunner } from '../src/bench/runBench';
import { TrainerSession } from '../src/trainer/session';
import { CaptureRecorder, recordDevice } from '../src/ble/capture';
import { advance, runningSim, useFakeClock } from './helpers';

/** First-order response from `from` to `to`, sampled at 1 Hz. */
function response(from: number, to: number, tauMs: number, stepMs = 40_000): Sample[] {
  const out: Sample[] = [];
  for (let t = 1000; t <= stepMs; t += 1000) out.push({ t, powerW: to + (from - to) * Math.exp(-t / tauMs), cadenceRpm: 85 });
  return out;
}

describe('bench plan', () => {
  it('stays easy: capped at min(70% FTP, 200 W), no ramps', () => {
    expect(capW()).toBe(200);
    expect(capW(250)).toBe(175);
    expect(targets({ easyW: 300 })).toEqual({ low: 140, high: 200 });
    expect(targets({ easyW: 150, ftpW: 180 })).toEqual({ low: 90, high: 126 });
    const plan = buildPlan({ easyW: 120, paths: ['ftms', 'wahoo'] });
    const ergTargets = new Set(plan.filter((s) => s.kind === 'erg').map((s) => s.targetW));
    expect([...ergTargets]).toEqual([85, 120]);
    expect(plan.filter((s) => s.kind === 'break')).toHaveLength(1);
    expect(planDurationMs(plan)).toBeLessThanOrEqual(8 * 60_000);
  });
});

describe('transition analysis', () => {
  it('a brisk response "follows"', () => {
    const t = analyzeTransition('ftms', 85, 120, response(85, 120, 2000), 40_000);
    expect(t.verdict).toBe('follows');
    expect(t.settleMs).toBeLessThanOrEqual(8000);
    expect(Math.abs(t.errorW!)).toBeLessThan(2);
  });

  it('a sluggish response is "slow", a flat one "ignored"', () => {
    expect(analyzeTransition('ftms', 85, 120, response(85, 120, 25_000), 40_000).verdict).toBe('slow');
    expect(analyzeTransition('ftms', 85, 120, response(85, 86, 1000), 40_000).verdict).toBe('ignored');
    expect(analyzeTransition('ftms', 85, 120, [], 40_000).verdict).toBe('no-data');
  });

  it('measures from the power actually reached, not the previous target', () => {
    // brake stuck at 120 W: going "up" to 120 proves nothing, going "down" to 85 shows it is ignored
    const flat = response(120, 120, 1000);
    expect(analyzeTransition('ftms', 85, 120, flat, 40_000, 120).verdict).toBe('no-change');
    expect(analyzeTransition('ftms', 120, 85, flat, 40_000, 120).verdict).toBe('ignored');
  });

  it('judges a path, ignoring adjusted steps', () => {
    const ok = analyzeTransition('ftms', 85, 120, response(85, 120, 2000), 40_000);
    const bad = { ...analyzeTransition('ftms', 120, 85, response(120, 121, 1000), 40_000), adjusted: true };
    expect(judgePath('ftms', [ok, ok, bad]).verdict).toBe('works');
    expect(judgePath('ftms', [ok]).verdict).toBe('inconclusive');
  });

  it('needs both of two target changes followed to call ERG working', () => {
    const ok = analyzeTransition('ftms', 85, 120, response(85, 120, 2000), 40_000);
    const miss = analyzeTransition('ftms', 120, 85, response(120, 121, 1000), 40_000);
    expect(judgePath('ftms', [ok, ok]).verdict).toBe('works');
    expect(judgePath('ftms', [ok, miss]).verdict).not.toBe('works');
    expect(judgePath('ftms', [ok, ok, miss]).verdict).toBe('works');
  });
});

describe('BenchRunner on the simulated H3', () => {
  beforeEach(useFakeClock);
  afterEach(() => vi.useRealTimers());

  async function setup(simOpts = {}, paths: ('ftms' | 'wahoo' | 'cycleOps')[] = ['ftms', 'wahoo']) {
    const sim = runningSim(simOpts);
    const rec = new CaptureRecorder('bench', 'sim');
    const session = new TrainerSession(recordDevice(sim, rec), { log: (m) => rec.log(m) });
    await session.open(paths[0]);
    const runner = new BenchRunner(session, buildPlan({ easyW: 120, paths }), rec);
    return { sim, rec, session, runner };
  }

  it('runs both mini-sessions and finds ERG working on FTMS and Wahoo', async () => {
    const { sim, rec, session, runner } = await setup();
    const done = runner.run();
    await advance(5 * 60_000);
    expect(runner.view.status).toBe('waiting'); // break between mini-sessions
    runner.continue();
    await advance(4 * 60_000);
    const s = await done;
    expect(s.status).toBe('done');
    expect(s.liveData).toBe(true);
    expect(s.results.map((r) => [r.path, r.verdict])).toEqual([['ftms', 'works'], ['wahoo', 'works']]);
    expect(s.transitions.filter((t) => t.path === 'ftms')).toHaveLength(4);
    expect(s.transitions.filter((t) => t.path === 'wahoo')).toHaveLength(3);
    expect(sim.targetW).toBeUndefined(); // released at the end
    expect(rec.capture.summary?.status).toBe('done');
    await session.close();
    sim.stop();
  });

  it('never asks for more than the plan targets', async () => {
    const { sim, session, runner } = await setup();
    const seen = new Set<number>();
    const iv = setInterval(() => { if (sim.targetW !== undefined) seen.add(sim.targetW); }, 500);
    const done = runner.run();
    await advance(5 * 60_000);
    runner.finish();
    await advance(1000);
    await done;
    clearInterval(iv);
    expect(Math.max(...seen)).toBe(120);
    await session.close();
    sim.stop();
  });

  it('reports "ignored" when the trainer acks targets but the brake never moves', async () => {
    const { sim, session, runner } = await setup({ ftmsControls: false }, ['ftms']);
    const done = runner.run();
    await advance(5 * 60_000);
    const s = await done;
    expect(s.results[0]).toMatchObject({ path: 'ftms', verdict: 'ignored' });
    await session.close();
    sim.stop();
  });

  it('STOP releases the brake immediately', async () => {
    const { sim, session, runner } = await setup();
    const done = runner.run();
    await advance(45_000); // into the first ERG step
    expect(sim.targetW).toBe(85);
    runner.stop();
    await advance(500);
    const s = await done;
    expect(s.status).toBe('stopped');
    expect(sim.targetW).toBeUndefined();
    await session.close();
    sim.stop();
  });

  it('"Too hard" lowers the current and later targets by 20%', async () => {
    const { sim, session, runner } = await setup();
    const done = runner.run();
    await advance(45_000);
    runner.tooHard();
    await advance(1000);
    expect(sim.targetW).toBe(68);
    await advance(40_000);
    expect(sim.targetW).toBe(96);
    runner.stop();
    await advance(500);
    await done;
    await session.close();
    sim.stop();
  });

  it('releases the brake and pauses when cadence collapses, then resumes', async () => {
    const { sim, session, runner } = await setup();
    const done = runner.run();
    await advance(45_000);
    sim.cadenceRpm = 25;
    await advance(8000);
    expect(runner.view.status).toBe('paused');
    expect(sim.targetW).toBeUndefined();
    runner.resume(); // pressed while still barely pedaling: brake must stay off
    await advance(5000);
    expect(runner.view.status).toBe('paused');
    expect(sim.targetW).toBeUndefined();
    sim.cadenceRpm = 85;
    await advance(4000);
    expect(runner.view.status).toBe('running');
    expect(sim.targetW).toBe(85);
    runner.stop();
    await advance(500);
    await done;
    await session.close();
    sim.stop();
  });

  it('stays paused through a link drop, and a Too hard pressed while paused lowers the resumed target', async () => {
    const { sim, session, runner } = await setup();
    const done = runner.run();
    await advance(45_000);
    sim.cadenceRpm = 25;
    await advance(8000);
    expect(runner.view.status).toBe('paused');
    sim.drop();
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      await advance(250);
      seen.add(runner.view.status);
    }
    expect(seen.has('reconnecting')).toBe(true);
    expect(seen.has('running')).toBe(false); // never "running" with no target and no Resume
    expect(session.drops).toBe(1);
    expect(session.state).toBe('ready');
    expect(runner.view.status).toBe('paused'); // not "running" with no target
    expect(sim.targetW).toBeUndefined();
    runner.tooHard();
    runner.resume();
    sim.cadenceRpm = 85;
    await advance(4000);
    expect(runner.view.status).toBe('running');
    expect(sim.targetW).toBe(68); // 85 W × 0.8, not the old full target
    runner.stop();
    await advance(500);
    await done;
    await session.close();
    sim.stop();
  });

  it('releases the brake when cadence readings stop arriving', async () => {
    const { sim, session, runner } = await setup();
    const done = runner.run();
    await advance(45_000);
    expect(sim.targetW).toBe(85);
    sim.stop(); // still connected, but no more notifications
    await advance(10_000);
    expect(runner.view.status).toBe('paused');
    expect(sim.targetW).toBeUndefined();
    runner.stop();
    await advance(500);
    await done;
    await session.close();
  });

  it('does not start ERG until the rider has held 50+ rpm for 5 s', async () => {
    const { sim, session, runner } = await setup();
    sim.cadenceRpm = 0;
    const done = runner.run();
    await advance(40_000); // free spin is over, but nobody is pedaling
    expect(runner.view.step?.kind).toBe('free');
    expect(sim.targetW).toBeUndefined();
    sim.cadenceRpm = 20; // a half-hearted turn of the pedals is not enough
    await advance(10_000);
    expect(runner.view.step?.kind).toBe('free');
    sim.cadenceRpm = 80;
    await advance(3000);
    expect(runner.view.step?.kind).toBe('free'); // not held long enough yet
    await advance(4000);
    expect(runner.view.step?.kind).toBe('erg');
    expect(sim.targetW).toBe(85);
    runner.stop();
    await advance(500);
    await done;
    await session.close();
    sim.stop();
  });

  it('fails with a clear reason when no power or cadence ever arrives', async () => {
    const { sim, session, runner } = await setup();
    sim.cadenceRpm = 0;
    const done = runner.run();
    await advance(3 * 60_000);
    const s = await done;
    expect(s.status).toBe('failed');
    expect(s.reason).toMatch(/No power or cadence/);
    await session.close();
    sim.stop();
  });

  it('survives a link drop mid-step', async () => {
    const { sim, session, runner } = await setup({}, ['ftms']);
    const done = runner.run();
    await advance(90_000);
    sim.drop();
    await advance(3000);
    await advance(5 * 60_000);
    const s = await done;
    expect(s.drops).toBe(1);
    expect(s.status).toBe('done');
    expect(s.results[0].verdict).not.toBe('ignored');
    await session.close();
    sim.stop();
  });
});
