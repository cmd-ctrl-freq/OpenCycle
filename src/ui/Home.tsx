import { useEffect, useState } from 'preact/hooks';
import { getTransport, isSimMode } from '../ble';

export function Home() {
  const [available, setAvailable] = useState<boolean | undefined>();
  useEffect(() => { void getTransport().isAvailable().then(setAvailable); }, []);
  return (
    <>
      <div class="panel">
        <h2>Bluetooth</h2>
        {available === undefined && <p class="muted">Checking…</p>}
        {available === true && <p class="good">{isSimMode() ? 'Simulated trainer ready.' : 'Web Bluetooth is available in this browser.'}</p>}
        {available === false && (
          <p class="bad">
            Web Bluetooth is not available. Use Chrome or Edge (desktop or Android) over https or http://localhost.
            On Linux, enable <code>chrome://flags/#enable-experimental-web-platform-features</code> if needed.
          </p>
        )}
      </div>
      <div class="panel">
        <h2>Ride</h2>
        <p>
          Pick a workout on the <a href="#/workouts">workouts page</a>, or import your own .zwo, .erg or .mrc files. The
          trainer holds each target in ERG mode, and everything stays in this browser.
        </p>
        <a class="button primary" href="#/workouts">Choose a workout</a>
      </div>
      <div class="panel">
        <h2>Trainer checks</h2>
        <ol>
          <li><a href="#/probe">Trainer probe</a>: done for the H3 (fw 31.059): <span class="good">GO</span>.</li>
          <li><a href="#/bench">Bench test</a>: done: <span class="good">ERG works on FTMS and Wahoo</span>, settling in ~3–4 s.</li>
        </ol>
        {!isSimMode() && <p class="muted">Developer tip: add <code>?sim=1</code> to the URL to try everything against a simulated H3.</p>}
      </div>
    </>
  );
}
