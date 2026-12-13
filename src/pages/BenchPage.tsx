import { useEffect, useRef, useState } from 'preact/hooks';
import { GUIDE } from '../ui/links';
import { useLeaveWarning } from '../ui/leaveWarning';
import { useWakeLock } from '../ui/wakeLock';
import { getTransport, isSimMode } from '../ble';
import { CaptureRecorder, downloadCapture, recordDevice } from '../ble/capture';
import { ALL_OPTIONAL_SERVICES } from '../protocols/uuids';
import { TrainerSession } from '../trainer/session';
import { PATH_NAME, type ControlPath } from '../trainer/types';
import { buildPlan, capW, planDurationMs, targets, type BenchStep } from '../bench/plan';
import { BenchRunner, type BenchSummary, type BenchView } from '../bench/runBench';
import type { Transition } from '../bench/analyze';

type Phase = 'setup' | 'connecting' | 'running' | 'finished';

/** `?benchScale=0.1` shortens every step. Simulator only, for demos and end-to-end tests. */
function benchScale(): number | undefined {
  if (!isSimMode()) return undefined;
  const v = Number(new URLSearchParams(location.search).get('benchScale'));
  return v > 0 && v <= 1 ? v : undefined;
}

const VERDICT_CLASS: Record<string, string> = { works: 'good', slow: 'warn', ignored: 'bad', inconclusive: 'warn', unavailable: 'bad' };
const fmt = (x: number | undefined, unit = '') => (x === undefined ? '–' : `${Math.round(x)}${unit}`);

export function BenchPage() {
  const [phase, setPhase] = useState<Phase>('setup');
  const [easyW, setEasyW] = useState(120);
  const [ftpW, setFtpW] = useState<number | ''>('');
  const [withWahoo, setWithWahoo] = useState(true);
  const [withCycleOps, setWithCycleOps] = useState(false);
  const [view, setView] = useState<BenchView>();
  const [summary, setSummary] = useState<BenchSummary>();
  const [error, setError] = useState<string>();
  const [, force] = useState(0);
  const recRef = useRef<CaptureRecorder | undefined>(undefined);
  const runnerRef = useRef<BenchRunner | undefined>(undefined);
  const sessionRef = useRef<TrainerSession | undefined>(undefined);

  useEffect(() => () => {
    runnerRef.current?.stop();
    void sessionRef.current?.close();
  }, []);

  useWakeLock(phase === 'running');
  useLeaveWarning(phase === 'running', 'Leave the bench test? It stops here and the brake is released.');
  // Closing or reloading the tab doesn't unmount the page: release the brake on the way out, or the
  // trainer keeps the last target (best effort; the browser may not finish the write).
  useEffect(() => {
    if (phase !== 'running') return;
    const h = () => {
      runnerRef.current?.stop();
      void sessionRef.current?.close();
    };
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, [phase]);

  const ftp = ftpW === '' ? undefined : ftpW;
  const paths: ControlPath[] = ['ftms', ...(withWahoo ? (['wahoo'] as const) : []), ...(withCycleOps ? (['cycleOps'] as const) : [])];
  const plan = buildPlan({ easyW, ftpW: ftp, paths, scale: benchScale() });
  const { low, high } = targets({ easyW, ftpW: ftp });

  async function start() {
    setError(undefined);
    setSummary(undefined);
    const transport = getTransport();
    const rec = new CaptureRecorder('bench', transport.kind);
    recRef.current = rec;
    rec.capture.summary = undefined;
    rec.log(`config: easy ${easyW} W, ftp ${ftp ?? '-'} W, targets ${low}/${high} W, paths ${paths.join(',')}`);
    setPhase('connecting');
    let session: TrainerSession;
    try {
      const raw = await transport.requestDevice({ optionalServices: ALL_OPTIONAL_SERVICES, acceptAllDevices: true });
      session = new TrainerSession(recordDevice(raw, rec), { log: (m) => rec.log(m) });
      sessionRef.current = session;
      await session.open(paths[0]);
    } catch (e) {
      rec.error(String(e));
      setError(/NotFoundError/.test(String(e)) ? 'No trainer chosen. Make sure no other app is connected to it, then retry.' : String(e));
      setPhase('setup');
      await sessionRef.current?.close(false);
      return;
    }
    const runner = new BenchRunner(session, plan, rec);
    runnerRef.current = runner;
    runner.onUpdate((v) => setView({ ...v }));
    setPhase('running');
    let s: BenchSummary;
    try {
      s = await runner.run();
    } catch (e) {
      // Never leave the page on "running" with the brake on: release, close and say what happened.
      rec.error(`bench run failed: ${String(e)}`);
      await session.close();
      setError(`The bench test stopped because of an error, and the brake was released: ${e instanceof Error ? e.message : String(e)}. Download the capture and send it in.`);
      setView({ ...runner.view });
      setPhase('setup');
      return;
    }
    setSummary(s);
    setView({ ...runner.view });
    setPhase('finished');
    await session.close();
    force((n) => n + 1);
  }

  const r = runnerRef.current;

  return (
    <>
      {phase === 'setup' && (
        <div class="panel">
          <h2>Easy-spin bench test</h2>
          <ol class="checklist">
            <li>Run the <a href="#/probe">probe</a> first if you haven't. Close every other app that might connect to the trainer.</li>
            <li>This is <b>not a fitness test</b>. Targets switch between two easy levels with no ramp. Keep a normal cadence and let the trainer do the work.</li>
            <li>You can press <b>STOP</b> at any time (it releases the brake), or <b>Too hard</b> to lower every target by 20%.</li>
            <li>When it ends, press <b>Download capture</b>. To help others with the same trainer, <a href={GUIDE} target="_blank" rel="noopener">send in a trainer report</a> with the file.</li>
          </ol>
          <div class="form">
            <label>
              A wattage that feels easy
              <input type="number" min={60} max={200} step={5} value={easyW} onInput={(e) => setEasyW(Number((e.target as HTMLInputElement).value) || 120)} />
            </label>
            <label>
              FTP (optional)
              <input type="number" min={80} max={500} step={5} placeholder="unknown" value={ftpW} onInput={(e) => {
                const v = (e.target as HTMLInputElement).value;
                setFtpW(v === '' ? '' : Number(v));
              }} />
            </label>
            <label class="check"><input type="checkbox" checked={withWahoo} onChange={(e) => setWithWahoo((e.target as HTMLInputElement).checked)} /> Also check Wahoo control (shorter, after a break)</label>
            <label class="check"><input type="checkbox" checked={withCycleOps} onChange={(e) => setWithCycleOps((e.target as HTMLInputElement).checked)} /> Also check CycleOps control (experimental)</label>
          </div>
          <p class="muted">
            Targets: {low} W and {high} W (never above {capW(ftp)} W). About {Math.round(planDurationMs(plan) / 60_000)} min of riding
            {paths.length > 1 ? `, split into ${paths.length} parts with a break you control` : ''}.
          </p>
          <button class="primary" onClick={start}>Connect &amp; start</button>
          {error && <p class="bad">{error}</p>}
          {error && recRef.current && <button onClick={() => recRef.current && downloadCapture(recRef.current, 'bench')}>Download capture</button>}
        </div>
      )}

      {phase === 'connecting' && <div class="panel"><p>Choose the trainer in the browser's list…</p></div>}

      {(phase === 'running' || phase === 'finished') && view && r && (
        <LivePanel view={view} steps={r.steps} runner={r} finished={phase === 'finished'} />
      )}

      {phase === 'finished' && summary && (
        <div class="panel">
          <h2>Result</h2>
          <p class={summary.status === 'done' ? 'good' : summary.status === 'stopped' ? 'warn' : 'bad'} data-testid="bench-status">
            {summary.status === 'done' ? `Finished. ${summary.reason ?? ''}` : summary.status === 'stopped' ? 'Stopped. Brake released.' : `Test failed. ${summary.reason ?? ''}`}
          </p>
          {summary.results.map((p) => (
            <p key={p.path} class={`verdict ${VERDICT_CLASS[p.verdict]}`}>{PATH_NAME[p.path]}: {p.text}</p>
          ))}
          {summary.transitions.length > 0 && <TransitionTable ts={summary.transitions} />}
          <p class="muted">
            Live data: {summary.liveData ? 'yes' : 'no'} · link drops: {summary.drops} · intensity: {Math.round(summary.intensity * 100)}%
          </p>
          <div class="row">
            <button class="primary" onClick={() => recRef.current && downloadCapture(recRef.current, 'bench')}>Download capture</button>
            <button onClick={() => { setPhase('setup'); setView(undefined); }}>Back to setup</button>
          </div>
        </div>
      )}
    </>
  );
}

function LivePanel({ view, steps, runner, finished }: { view: BenchView; steps: BenchStep[]; runner: BenchRunner; finished: boolean }) {
  const step = view.step;
  const remaining = step && step.durationMs > 0 ? Math.max(0, step.durationMs - view.stepElapsedMs) : undefined;
  const counted = steps.filter((s) => s.kind !== 'break');
  const pos = step ? counted.indexOf(step) + 1 : 0;
  return (
    <div class="panel">
      <div class="row spread">
        <h2 data-testid="bench-step">{finished ? 'Done' : step?.label ?? ''}</h2>
        <span class="muted">{!finished && pos > 0 && `Step ${pos} of ${counted.length}`}{remaining !== undefined && !finished && ` · ${Math.ceil(remaining / 1000)} s left`}</span>
      </div>
      <div class="big">
        <div><span class="label">Target</span><span class="value">{view.target === undefined ? 'free' : `${view.target}`}</span><span class="unit">{view.target === undefined ? '' : 'W'}</span></div>
        <div><span class="label">Power</span><span class="value">{fmt(view.reading.powerW)}</span><span class="unit">W</span></div>
        <div><span class="label">Cadence</span><span class="value">{fmt(view.reading.cadenceRpm)}</span><span class="unit">rpm</span></div>
      </div>
      <Chart history={view.history} />
      {!finished && step && <p>{step.hint}</p>}
      {view.message && <p class="warn" data-testid="bench-message">{view.message}</p>}
      {!finished && (
        <div class="row">
          <button class="stop" onClick={() => runner.stop()}>STOP</button>
          {(view.status === 'running' || view.status === 'paused') && <button onClick={() => runner.tooHard()}>Too hard (−20%)</button>}
          {view.status === 'paused' && <button class="primary" onClick={() => runner.resume()}>Resume</button>}
          {view.status === 'waiting' && (
            <>
              <button class="primary" onClick={() => runner.continue()}>Continue</button>
              <button onClick={() => runner.finish()}>Finish here</button>
            </>
          )}
          {view.intensity < 1 && <span class="muted">Intensity {Math.round(view.intensity * 100)}%</span>}
        </div>
      )}
    </div>
  );
}

function Chart({ history }: { history: BenchView['history'] }) {
  if (history.length < 2) return null;
  const W = 600;
  const H = 120;
  const t0 = history[history.length - 1].t - 90_000;
  const max = Math.max(150, ...history.map((h) => Math.max(h.target ?? 0, h.powerW ?? 0))) * 1.1;
  const x = (t: number) => ((t - t0) / 90_000) * W;
  const y = (w: number) => H - (w / max) * H;
  const line = (key: 'target' | 'powerW') => {
    let d = '';
    let pen = false;
    for (const h of history) {
      const v = h[key];
      if (v === undefined) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${x(h.t).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Target and measured power, last 90 seconds">
      <path d={line('target')} class="target" />
      <path d={line('powerW')} class="power" />
    </svg>
  );
}

function TransitionTable({ ts }: { ts: Transition[] }) {
  return (
    <table class="kv">
      <thead><tr><td>Path</td><td>Change</td><td>Settled in</td><td>Steady power</td><td>Verdict</td></tr></thead>
      <tbody>
        {ts.map((t, i) => (
          <tr key={i}>
            <td>{PATH_NAME[t.path]}</td>
            <td>{t.fromW} → {t.toW} W</td>
            <td>{t.settleMs === undefined ? '–' : `${(t.settleMs / 1000).toFixed(1)} s`}</td>
            <td>{fmt(t.steadyW, ' W')}</td>
            <td>{t.verdict}{t.adjusted ? ' (adjusted)' : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
