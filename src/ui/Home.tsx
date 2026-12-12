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
        <h2>Testing status</h2>
        <ol>
          <li>
            <a href="#/probe">Trainer probe</a>: about 5 minutes, no riding. Checks that this browser can see the trainer and
            which control paths answer. <span class="good">Done for the H3 (fw 31.059): GO.</span>
          </li>
          <li>
            <a href="#/bench">Bench test</a>: an easy spin of about 7 minutes with a break. Checks that the trainer really
            follows ERG targets, and how quickly.
          </li>
        </ol>
        <p class="muted">ERG workouts unlock after the bench test results are in.</p>
        {!isSimMode() && <p class="muted">Developer tip: add <code>?sim=1</code> to the URL to try everything against a simulated H3.</p>}
      </div>
    </>
  );
}
