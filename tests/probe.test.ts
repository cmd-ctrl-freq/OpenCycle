import { describe, expect, it } from 'vitest';
import { SimTrainer } from '../src/ble/sim';
import { CaptureRecorder } from '../src/ble/capture';
import { runProbe } from '../src/probe/runProbe';
import { CHR } from '../src/protocols/uuids';

/** Drives sim time from the probe's wait() so tests run instantly and deterministically. */
function harness(sim: SimTrainer) {
  let clock = 0;
  const rec = new CaptureRecorder('probe', 'sim', () => clock);
  const wait = async (ms: number) => {
    // advance in slices, yielding so microtask responses get delivered
    for (let t = 0; t < ms; t += 100) {
      sim.advance(100);
      clock += 100;
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  return { rec, wait };
}

describe('runProbe against the simulator', () => {
  it('reports GO with all three control paths on a default H3 sim', async () => {
    const sim = new SimTrainer();
    sim.cadenceRpm = 0; // nobody riding
    const { rec, wait } = harness(sim);
    const s = await runProbe(sim, rec, { wait, listenMs: 3000 });
    expect(s.firmware).toBe('31.064-sim');
    expect(s.control).toEqual({ ftms: 'answered', wahoo: 'answered', cycleOps: 'answered' });
    expect(s.verdict).toMatch(/^GO/);
    expect(s.notifyRates.cpMeasurement).toBeCloseTo(1, 0);
    expect(s.powerRange).toEqual({ minW: 0, maxW: 2000, incrementW: 1 });
    expect(s.ftmsFeatures?.target).toContain('powerTarget');
  });

  it('never applies load', async () => {
    const sim = new SimTrainer();
    sim.cadenceRpm = 0;
    const { rec, wait } = harness(sim);
    await runProbe(sim, rec, { wait, listenMs: 1000 });
    expect(sim.targetW).toBeUndefined();
    const ergWrites = sim.writes.filter(
      (w) => (w.chr === CHR.ftmsControlPoint && w.data[0] === 0x05) || (w.chr === CHR.wahooTrainer && w.data[0] === 0x42),
    );
    expect(ergWrites).toEqual([]);
    // FTMS control is handed back with Reset
    expect(sim.writes.some((w) => w.chr === CHR.ftmsControlPoint && w.data[0] === 0x01)).toBe(true);
  });

  it('a probe cancelled after taking FTMS control still hands it back and unsubscribes', async () => {
    const sim = new SimTrainer();
    sim.cadenceRpm = 0;
    const { rec, wait } = harness(sim);
    const abort = new AbortController();
    // Cancel right after the FTMS control request is written.
    let aborted = false;
    const tick = async (ms: number) => {
      if (!aborted && sim.writes.some((w) => w.chr === CHR.ftmsControlPoint && w.data[0] === 0x00)) {
        aborted = true;
        abort.abort();
      }
      await wait(ms);
    };
    await expect(runProbe(sim, rec, { wait: tick, listenMs: 1000, signal: abort.signal })).rejects.toThrow(/aborted/);
    expect(aborted).toBe(true);
    expect(sim.writes.some((w) => w.chr === CHR.ftmsControlPoint && w.data[0] === 0x01)).toBe(true); // Reset
    expect(sim.writes.some((w) => w.chr === CHR.cycleOpsControl)).toBe(false); // stopped before the last path
  });

  it('records a capture with GATT inventory and events', async () => {
    const sim = new SimTrainer();
    const { rec, wait } = harness(sim);
    await runProbe(sim, rec, { wait, listenMs: 1000 });
    const cap = JSON.parse(rec.toJSON());
    expect(cap.kind).toBe('probe');
    expect(cap.gatt.map((s: { name?: string }) => s.name)).toEqual(
      expect.arrayContaining(['svc:fitnessMachine', 'svc:cyclingPower', 'svc:cycleOps', 'svc:deviceInfo']),
    );
    expect(cap.events.some((e: { type: string }) => e.type === 'notify')).toBe(true);
    expect(cap.summary.verdict).toMatch(/^GO/);
  });

  it('reports PARTIAL when power is visible but nothing answers', async () => {
    const sim = new SimTrainer({ ftms: false, wahoo: false, cycleOps: false });
    const { rec, wait } = harness(sim);
    const s = await runProbe(sim, rec, { wait, listenMs: 500 });
    expect(s.control).toEqual({ ftms: 'absent', wahoo: 'absent', cycleOps: 'absent' });
    expect(s.verdict).toMatch(/^PARTIAL/);
  });
});
