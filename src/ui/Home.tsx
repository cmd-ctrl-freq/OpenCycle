import { useEffect, useState } from 'preact/hooks';
import { GUIDE, TESTED } from './links';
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
        <h2>Check your trainer</h2>
        <p>
          OpenCycle should work with most Bluetooth smart trainers, but it has only been confirmed on a few
          (see <a href={TESTED} target="_blank" rel="noopener">tested trainers</a>).
        </p>
        <ol>
          <li><a href="#/probe">Trainer probe</a>: 2 minutes, no riding. Shows whether your trainer can be controlled.</li>
          <li><a href="#/bench">Bench test</a>: about 7 minutes of easy riding. Shows whether it holds a target power.</li>
        </ol>
        <p class="muted">
          Then <a href={GUIDE} target="_blank" rel="noopener">send in a trainer report</a> so your trainer can join the list.
          No trainer? Add <code>?sim=1</code> to the address to try everything with a simulated one.
        </p>
      </div>
    </>
  );
}
