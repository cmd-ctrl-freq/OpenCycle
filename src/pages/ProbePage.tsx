import { useEffect, useRef, useState } from 'preact/hooks';
import { GUIDE } from '../ui/links';
import { getTransport } from '../ble';
import { CaptureRecorder, describeEvent, downloadCapture } from '../ble/capture';
import type { BleDevice } from '../ble/transport';
import { ALL_OPTIONAL_SERVICES } from '../protocols/uuids';
import { runProbe, type ProbeSummary } from '../probe/runProbe';

type State = 'idle' | 'choosing' | 'running' | 'done' | 'failed';

const PATH_LABEL: Record<string, string> = {
  absent: 'not present',
  answered: 'answered ✓',
  rejected: 'present, rejected',
  'no-response': 'present, no response',
  error: 'error',
};

/**
 * The probe still running, if any. Leaving the page aborts it, but it takes a moment to wind down; a new
 * probe waits for it so the old one's disconnect can't cut the new connection (Chrome hands both the same
 * device object).
 */
let running: Promise<unknown> | undefined;

export function ProbePage() {
  const [state, setState] = useState<State>('idle');
  const [lines, setLines] = useState<string[]>([]);
  const [summary, setSummary] = useState<ProbeSummary>();
  const [error, setError] = useState<string>();
  const recRef = useRef<CaptureRecorder | undefined>(undefined);
  const devRef = useRef<BleDevice | undefined>(undefined);
  const abortRef = useRef<AbortController | undefined>(undefined);

  function cancel() {
    abortRef.current?.abort();
    devRef.current?.disconnect();
  }
  useEffect(() => cancel, []); // leaving the page cancels a probe in progress

  async function start() {
    const transport = getTransport();
    const rec = new CaptureRecorder('probe', transport.kind);
    recRef.current = rec;
    setLines([]);
    setSummary(undefined);
    setError(undefined);
    rec.onEvent((e) => setLines((l) => [...l, describeEvent(e)]));
    setState('choosing');
    let device: BleDevice;
    try {
      // Must run straight from the click handler: browsers require a user gesture.
      device = await transport.requestDevice({ optionalServices: ALL_OPTIONAL_SERVICES, acceptAllDevices: true });
    } catch (e) {
      const msg = String(e);
      rec.error(`requestDevice: ${msg}`);
      setError(
        /NotFoundError/.test(msg)
          ? 'No device chosen. If the trainer was not in the list, check that no other app is connected to it, then retry. If it still does not appear, check with nRF Connect (see the checklist).'
          : msg,
      );
      setState('failed');
      return;
    }
    devRef.current = device;
    const abort = new AbortController();
    abortRef.current = abort;
    setState('running');
    await running?.catch(() => undefined);
    const probe = runProbe(device, rec, { signal: abort.signal });
    running = probe;
    try {
      const s = await probe;
      setSummary(s);
      setState('done');
    } catch (e) {
      rec.error(String(e));
      setError(abort.signal.aborted ? 'Probe cancelled. The capture so far can still be downloaded.' : String(e));
      setState('failed');
    } finally {
      if (running === probe) running = undefined;
      device.disconnect();
    }
  }

  const busy = state === 'choosing' || state === 'running';

  return (
    <>
      <div class="panel">
        <h2>Trainer probe (no riding, no resistance applied)</h2>
        <ol class="checklist">
          <li>Plug in the trainer and wait for its light. Nobody needs to be on the bike.</li>
          <li>
            <b>Close every other app that might be connected</b>: the manufacturer's app, Zwift, head units.
            Many trainers accept <b>only one Bluetooth connection</b>, and a hidden connection makes them vanish from scans. Turning off
            Bluetooth on your phone is the quickest way to be sure.
          </li>
          <li>Press <b>Start probe</b>, then pick the trainer in the browser's list (it may be listed by brand, model or a serial number).</li>
          <li>
            Wait about 20 seconds, then press <b>Download capture</b>. To add your trainer to the tested list,
            {' '}<a href={GUIDE} target="_blank" rel="noopener">send in a trainer report</a> with the file.
          </li>
        </ol>
        <div class="row">
          <button class="primary" onClick={start} disabled={busy}>
            {state === 'choosing' ? 'Choose the trainer…' : state === 'running' ? 'Probing…' : 'Start probe'}
          </button>
          {state === 'running' && <button onClick={cancel}>Cancel</button>}
          <button onClick={() => recRef.current && downloadCapture(recRef.current, 'probe')} disabled={!recRef.current || busy}>
            Download capture
          </button>
        </div>
        {error && <p class="bad">{error}</p>}
      </div>

      {summary && (
        <div class="panel">
          <h2>Result</h2>
          <p class={`verdict ${summary.verdict.startsWith('GO') ? 'good' : summary.verdict.startsWith('PARTIAL') ? 'warn' : 'bad'}`}>
            {summary.verdict}
          </p>
          <table class="kv">
            <tbody>
              <tr><td>Device</td><td>{summary.deviceName ?? '(no name)'}</td></tr>
              <tr><td>Manufacturer / model</td><td>{summary.manufacturer ?? '?'} / {summary.model ?? '?'}</td></tr>
              <tr><td>Firmware / software / hardware</td><td>{summary.firmware ?? '?'} / {summary.software ?? '?'} / {summary.hardware ?? '?'}</td></tr>
              <tr><td>Services visible</td><td>{summary.services.join(', ')}</td></tr>
              <tr><td>FTMS targets supported</td><td>{summary.ftmsFeatures?.target.join(', ') ?? '-'}</td></tr>
              <tr><td>Power range</td><td>{summary.powerRange ? `${summary.powerRange.minW}–${summary.powerRange.maxW} W (step ${summary.powerRange.incrementW})` : '-'}</td></tr>
              <tr><td>Notification rates (Hz)</td><td>{Object.entries(summary.notifyRates).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}</td></tr>
              {(['ftms', 'wahoo', 'cycleOps'] as const).map((k) => (
                <tr key={k}>
                  <td>Control path: {k}</td>
                  <td>
                    {PATH_LABEL[summary.control[k]]}
                    {summary.controlDetail[k] && <span class="muted"> {summary.controlDetail[k]}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lines.length > 0 && (
        <div class="panel">
          <h2>Log</h2>
          <pre class="log" data-testid="probe-log">{lines.join('\n')}</pre>
        </div>
      )}
    </>
  );
}
