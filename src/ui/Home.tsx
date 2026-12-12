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
        <p>
          Step 1 is the <a href="#/probe">trainer probe</a>. It takes about 5 minutes with no riding. It checks whether this
          browser can see your trainer and which control paths answer, then saves a capture file.
        </p>
        <p class="muted">The guided bench test and ERG workouts unlock after the probe results are in.</p>
        {!isSimMode() && <p class="muted">Developer tip: add <code>?sim=1</code> to the URL to try everything against a simulated H3.</p>}
      </div>
    </>
  );
}
